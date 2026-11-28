/**
 * Byte-range media streaming for the canvas panel.
 *
 * The video viewer used to read the whole file through the workspace channel and hand a Blob
 * to <video>. That path is capped (32 MiB per full read) and holds the file in memory, so large
 * videos could not play at all. A media element that is pointed at an HTTP source with
 * `Accept-Ranges` streams and seeks by itself — the browser only fetches the ranges it needs,
 * which is what keeps a 100 GB file playable without holding more than a few MB.
 *
 * This module is deliberately free of plugin context so it can be tested directly: it parses
 * one Range header and serves that window of the file.
 */
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

// Extensions the panel may hand to a media element. Chromium demuxes the container, not the
// codec, so mkv/avi/flv still arrive here with their real type; the client refuses them with
// an explanation instead of asking the element to decode something it cannot.
export const MEDIA_TYPES = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'video/ogg',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  flv: 'video/x-flv',
  wmv: 'video/x-ms-wmv',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  ts: 'video/mp2t',
  mts: 'video/mp2t',
  m2ts: 'video/mp2t',
  '3gp': 'video/3gpp',
  vob: 'video/mpeg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  oga: 'audio/ogg',
}

// Files the panel will ask the operating system to play. Only media: opening whatever path a
// page names in the OS shell would turn this route into a launcher.
export const OPENABLE_MEDIA = Object.keys(MEDIA_TYPES)

const extensionOf = (filePath) => {
  const match = /\.([a-z0-9]+)$/i.exec(String(filePath || ''))
  return match ? match[1].toLowerCase() : ''
}

export const mediaTypeOf = (filePath) => MEDIA_TYPES[extensionOf(filePath)] || 'application/octet-stream'
export const isOpenableMedia = (filePath) => OPENABLE_MEDIA.includes(extensionOf(filePath))

const CHUNK = 1024 * 1024

/**
 * Parse one Range header against a known size.
 *   null                        → no usable range, serve the whole file
 *   { invalid: true }           → malformed, answer 416
 *   { unsatisfiable: true }     → beyond the end, answer 416
 *   { start, end }              → inclusive byte window
 */
export const parseByteRange = (header, size) => {
  const total = Math.max(0, Math.floor(Number(size) || 0))
  const text = String(header || '').trim()
  if (!text) return null
  const match = /^bytes=(\d*)-(\d*)$/i.exec(text)
  if (!match) return { invalid: true }
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return { invalid: true }
  let start
  let end
  if (rawStart === '') {
    // Suffix form: the last N bytes, which is how players fetch an MP4 index at the end.
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true }
    start = Math.max(0, total - Math.floor(suffix))
    end = total - 1
  } else {
    start = Number(rawStart)
    if (!Number.isFinite(start)) return { invalid: true }
    if (rawEnd === '') end = total - 1
    else {
      const wanted = Number(rawEnd)
      if (!Number.isFinite(wanted)) return { invalid: true }
      end = Math.min(Math.floor(wanted), total - 1)
    }
  }
  start = Math.floor(start)
  end = Math.floor(end)
  if (total <= 0) return { unsatisfiable: true }
  if (start > end || start >= total) return { unsatisfiable: true }
  return { start, end }
}

const headersFor = ({ type, size, start, end, partial, cors }) =>
  Object.assign(
    {
      'content-type': type,
      'accept-ranges': 'bytes',
      // A re-export produces a new file at the same path; a cached window would then be stale.
      'cache-control': 'no-store',
      'content-length': String(partial ? end - start + 1 : size),
    },
    partial ? { 'content-range': 'bytes ' + start + '-' + end + '/' + size } : {},
    cors || {},
  )

/**
 * Serve the whole file or one window of it. Returns the HTTP status so the caller can log or
 * assert; streaming continues after the return.
 */
export const serveMedia = ({ absolutePath, size, type, rangeHeader, head, response, nodeStyle, cors }) => {
  const total = Math.max(0, Math.floor(Number(size) || 0))
  const parsed = parseByteRange(rangeHeader, total)

  if (parsed && (parsed.invalid || parsed.unsatisfiable)) {
    const headers = Object.assign(
      {
        'content-type': type,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
        'content-range': 'bytes */' + total,
        'content-length': '0',
      },
      cors || {},
    )
    if (nodeStyle) {
      response.writeHead(416, headers)
      response.end()
    }
    return { status: 416, headers }
  }

  const partial = Boolean(parsed)
  const start = partial ? parsed.start : 0
  const end = partial ? parsed.end : total - 1
  const headers = headersFor({ type, size: total, start, end, partial, cors })

  // HEAD reports the shape of the answer without opening the file.
  if (head) {
    if (nodeStyle) {
      response.writeHead(partial ? 206 : 200, headers)
      response.end()
    }
    return { status: partial ? 206 : 200, headers }
  }

  const stream = fs.createReadStream(absolutePath, { start, end, highWaterMark: CHUNK })
  const status = partial ? 206 : 200

  if (nodeStyle) {
    // The status and the range headers must be written before the first chunk: piping alone
    // would let node send its default 200 with chunked encoding and no length.
    response.writeHead(status, headers)
    const calling = pipeline(stream, response)
    // A player that seeks away closes the connection; that is normal, not an error.
    calling.catch(() => {})
    return { status, headers }
  }

  return { status, headers, body: Readable.toWeb(stream) }
}

/** Build the Fetch-style response the web adapter expects, or null for the node adapter. */
export const mediaResponse = (result) =>
  result && result.body ? new Response(result.body, { status: result.status, headers: result.headers }) : null

/** Best-effort "open with the system player"; detached so the request can finish. */
export const openWithSystemPlayer = async (absolutePath) => {
  const { spawn } = await import('node:child_process')
  const options = { detached: true, stdio: 'ignore', windowsHide: true }
  let child
  if (process.platform === 'win32') {
    // `start` takes the first quoted argument as the window title, so pass an empty one.
    child = spawn('cmd.exe', ['/c', 'start', '', absolutePath], options)
  } else if (process.platform === 'darwin') {
    child = spawn('open', [absolutePath], options)
  } else {
    child = spawn('xdg-open', [absolutePath], options)
  }
  if (child && typeof child.unref === 'function') child.unref()
  return true
}

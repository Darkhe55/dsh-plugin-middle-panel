/**
 * Byte-range media streaming for the canvas panel.
 *
 * The video viewer used to read the whole file through the workspace channel and hand a Blob
 * to <video>. That path is capped (32 MiB per full read) and holds the file in memory, so large
 * videos could not play at all. A media element pointed at an HTTP source with `Accept-Ranges`
 * streams and seeks by itself, which is what keeps a 100 GB file playable without holding more
 * than a few MB.
 *
 * Two details decide whether *seeking* works, and both were wrong in the first version:
 *
 *   - `Cache-Control: no-store` tells Chromium not to keep the ranges it fetched, and a media
 *     element that cannot cache ranges refuses to seek. The response is cacheable now, with an
 *     ETag so a re-exported file is not served from a stale window.
 *   - Answering `Range: bytes=0-` with the entire file keeps one response in flight for the whole
 *     file; a seek then has to abandon it. Responses are capped to a window the player can drain
 *     quickly, which is how streaming servers behave.
 *
 * This module is free of plugin context so it can be tested directly.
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

const CHUNK = 1024 * 1024

const extensionOf = (filePath) => {
  const match = /\.([a-z0-9]+)$/i.exec(String(filePath || ''))
  return match ? match[1].toLowerCase() : ''
}

export const mediaTypeOf = (filePath) => MEDIA_TYPES[extensionOf(filePath)] || 'application/octet-stream'
export const isOpenableMedia = (filePath) => OPENABLE_MEDIA.includes(extensionOf(filePath))

/** A validator that changes whenever the file is replaced. */
export const etagOf = (size, mtimeMs) => '"' + String(Math.floor(Number(size) || 0)) + '-' + String(Math.floor(Number(mtimeMs) || 0)) + '"'

/**
 * Parse one Range header against a known size.
 *   null                        → no usable range, serve the whole file
 *   { invalid: true }           → malformed, answer 416
 *   { unsatisfiable: true }     → beyond the end, answer 416
 *   { start, end }              → inclusive byte window
 * A multi-range request is answered with its first range: the spec allows serving one.
 */
export const parseByteRange = (header, size) => {
  const total = Math.max(0, Math.floor(Number(size) || 0))
  const text = String(header || '').trim()
  if (!text) return null
  const specs = /^bytes=(.+)$/i.exec(text)
  if (!specs) return { invalid: true }
  const first = specs[1].split(',')[0].trim()
  const match = /^(\d*)-(\d*)$/.exec(first)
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

/**
 * If-Range carries either the entity tag we emitted or an HTTP date. Chromium sends the
 * date form when it revalidates, so comparing only against the tag made every later
 * range request look stale and the whole file came back instead of the range — which is
 * exactly how a streamed video turns into a playback failure.
 */
export const ifRangeMatches = (value, etag, lastModified) => {
  const given = String(value || '').trim()
  if (!given) return true
  if (given.startsWith('"') || given.startsWith('W/')) return !etag || given === etag
  const when = Date.parse(given)
  if (!Number.isFinite(when)) return true
  const ours = lastModified ? Date.parse(lastModified) : NaN
  if (!Number.isFinite(ours)) return true
  // A date validator matches while the resource has not been modified since it.
  return Math.floor(ours / 1000) <= Math.floor(when / 1000)
}

const headersFor = ({ type, size, start, end, partial, cors, etag, lastModified }) =>
  Object.assign(
    {
      'content-type': type,
      'accept-ranges': 'bytes',
      // Cacheable: a media element only seeks when it can keep the ranges it has fetched.
      // `must-revalidate` plus the ETag keeps a re-exported file from being served stale.
      'cache-control': 'private, max-age=0, must-revalidate',
      'content-length': String(partial ? end - start + 1 : size),
      'x-content-type-options': 'nosniff',
    },
    etag ? { etag } : {},
    lastModified ? { 'last-modified': lastModified } : {},
    partial ? { 'content-range': 'bytes ' + start + '-' + end + '/' + size } : {},
    cors || {},
  )

/**
 * Serve the whole file or one window of it. Returns the HTTP status so the caller can log or
 * assert; streaming continues after the return.
 *
 * `ifRange` is honoured like a media server: a validator that no longer matches means the
 * resource was replaced, so the answer starts from the beginning instead of mixing bytes.
 */
export const serveMedia = ({ absolutePath, size, type, rangeHeader, ifRange, head, response, nodeStyle, cors, etag, lastModified }) => {
  const total = Math.max(0, Math.floor(Number(size) || 0))
  let parsed = parseByteRange(rangeHeader, total)
  if (parsed && ifRange && !ifRangeMatches(ifRange, etag, lastModified)) parsed = null

  if (parsed && (parsed.invalid || parsed.unsatisfiable)) {
    const headers = Object.assign(
      {
        'content-type': type,
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=0, must-revalidate',
        'content-range': 'bytes */' + total,
        'content-length': '0',
      },
      etag ? { etag } : {},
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
  const headers = headersFor({ type, size: total, start, end, partial, cors, etag, lastModified })
  const status = partial ? 206 : 200

  // HEAD reports the shape of the answer without opening the file.
  if (head) {
    if (nodeStyle) {
      response.writeHead(status, headers)
      response.end()
    }
    return { status, headers }
  }

  const stream = fs.createReadStream(absolutePath, { start, end, highWaterMark: CHUNK })

  if (nodeStyle) {
    // The status and the range headers must be written before the first chunk: piping alone
    // would let node send its default 200 with chunked encoding and no length.
    response.writeHead(status, headers)
    // A player that seeks away kills the response. Destroying the reader immediately is what
    // keeps the disk quiet and the connection free for the next range.
    const destroy = () => stream.destroy()
    if (response && typeof response.on === 'function') {
      response.on('close', destroy)
      response.on('error', destroy)
    }
    pipeline(stream, response).catch(() => {})
    return { status, headers }
  }

  return { status, headers, body: Readable.toWeb(stream) }
}

/** Build the Fetch-style response the web adapter expects, or null for the node adapter. */
export const mediaResponse = (result) =>
  result && result.body ? new Response(result.body, { status: result.status, headers: result.headers }) : null

/**
 * Best-effort "open with the system player"; detached so the request can finish.
 *
 * `cmd /c start` would re-parse the path, so a file name containing `&` could turn into a
 * second command. `url.dll,FileProtocolHandler` is the shell's own "open with the default
 * app" entry point and takes the path as a single argument. Windows paths need
 * backslashes: the workspace normalises them to slashes, which the handler does not accept.
 */
export const openWithSystemPlayer = async (absolutePath) => {
  const { spawn } = await import('node:child_process')
  const options = { detached: true, stdio: 'ignore', windowsHide: true }
  const launch = (command, args) => {
    try {
      const child = spawn(command, args, options)
      child.on('error', () => {})
      if (typeof child.unref === 'function') child.unref()
      return true
    } catch (error) {
      return false
    }
  }
  if (process.platform === 'win32') {
    const windowsPath = String(absolutePath).replace(/\//g, '\\')
    // The shell's own "open with the default app" entry point; the path is one argument, so
    // an ampersand in a file name cannot become a second command.
    if (launch('rundll32.exe', ['url.dll,FileProtocolHandler', windowsPath])) return true
    // Some installs block rundll32; the shell is the next best thing, with backslashes
    // because the workspace keeps paths in slash form.
    return launch('explorer.exe', [windowsPath])
  }
  if (process.platform === 'darwin') return launch('open', [absolutePath])
  return launch('xdg-open', [absolutePath])
}

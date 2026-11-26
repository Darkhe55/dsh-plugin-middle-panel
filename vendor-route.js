import { promises as fsp } from 'node:fs'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// Every vendored payload gets a prefix of its own. Files are version-pinned, so they are
// served immutable; nothing else on disk is reachable through the route.
const ROOTS = [
  { name: 'pdfjs', root: path.join(here, 'vendor', 'pdfjs') },
  { name: 'katex', root: path.join(here, 'vendor', 'katex') },
]
const DEFAULT_ROOT = 'pdfjs'
const QUERY_PATH = '/dsh-canvas/vendor'
const prefixOf = (name) => '/dsh-canvas/vendor/' + name + '/'

const VENDOR_TYPES = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
}

const rootOf = (name) => ROOTS.find((entry) => entry.name === name) || null

export const vendorRoot = rootOf(DEFAULT_ROOT).root
export const vendorRoots = ROOTS.map((entry) => ({ name: entry.name, root: entry.root }))

// Resolve a request path inside one vendored tree and refuse anything that escapes it:
// the route serves a fixed tree, not the filesystem.
export const resolveVendorPath = (requestPath, rootName = DEFAULT_ROOT) => {
  const entry = rootOf(rootName)
  if (!entry) return null
  const raw = String(requestPath || '').replace(/^\/+/, '')
  if (!raw) return null
  const absolute = path.resolve(entry.root, raw)
  const relative = path.relative(entry.root, absolute)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
  return absolute
}

const walk = (dir, prefix, out) => {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const relative = prefix ? prefix + '/' + entry.name : entry.name
    if (entry.isDirectory()) walk(path.join(dir, entry.name), relative, out)
    else out.push(relative)
  }
  return out
}

export const listVendorFiles = (rootName = DEFAULT_ROOT) => {
  const entry = rootOf(rootName)
  return entry ? walk(entry.root, '', []) : []
}

/** `?f=` names either `root/file` or, for the original callers, a bare pdfjs path. */
const splitQueryName = (value) => {
  const clean = String(value || '').replace(/^\/+/, '')
  const slash = clean.indexOf('/')
  if (slash > 0) {
    const name = clean.slice(0, slash)
    if (rootOf(name)) return { root: name, relative: clean.slice(slash + 1) }
  }
  return { root: DEFAULT_ROOT, relative: clean }
}

// One handler shape for every way of naming a file.
const makeHandler = (corsFor, rootName, fallbackName) => async (request, response) => {
  const nodeStyle = Boolean(response && typeof response.writeHead === 'function')
  const headerOf = (name) => {
    try {
      if (request && request.headers && typeof request.headers.get === 'function') {
        return request.headers.get(name) || ''
      }
      if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
    } catch {
      /* fall through */
    }
    return ''
  }
  const method = String((request && request.method) || '').toUpperCase()
  const cors =
    typeof corsFor === 'function'
      ? corsFor({ headers: { get: (name) => headerOf(name) } }, headerOf('host'))
      : undefined
  const send = (status, body, extra) => {
    const headers = Object.assign({}, cors || {}, extra || {})
    if (nodeStyle) {
      response.writeHead(status, headers)
      response.end(body)
      return undefined
    }
    return new Response(body, { status, headers })
  }
  if (method === 'OPTIONS') {
    if (!cors) return send(403, '')
    return nodeStyle ? send(204, '') : new Response(null, { status: 204, headers: Object.assign({}, cors) })
  }
  if (method !== 'GET' && method !== 'HEAD') return send(405, 'GET only')
  if (!cors) return send(403, 'origin not allowed')

  const url = String((request && request.url) || '')
  const pathPart = url.split('?')[0]
  const query = url.split('?')[1] || ''
  const fromQuery = new URLSearchParams(query).get('f')
  let targetRoot = rootName
  let relative = ''
  if (fromQuery) {
    const parsed = splitQueryName(decodeURIComponent(fromQuery))
    targetRoot = parsed.root
    relative = parsed.relative
  } else if (fallbackName) {
    relative = fallbackName
  } else {
    const prefix = prefixOf(rootName)
    relative = pathPart.startsWith(prefix) ? decodeURIComponent(pathPart.slice(prefix.length)) : ''
  }
  const absolute = resolveVendorPath(relative, targetRoot)
  if (!absolute) return send(400, 'bad path')

  let bytes
  try {
    bytes = await fsp.readFile(absolute)
  } catch {
    return send(404, 'not found')
  }
  const type = VENDOR_TYPES[path.extname(absolute).toLowerCase()] || 'application/octet-stream'
  return send(200, method === 'HEAD' ? '' : bytes, {
    'content-type': type,
    'content-length': String(bytes.length),
    'cache-control': 'public, max-age=31536000, immutable',
  })
}

// Register an exact route per file, because a host is not guaranteed to match a
// wildcard. Each registration is isolated: one refusal must not drop the rest.
export const registerVendorRoute = (ctx, corsFor) =>
  ctx.effect(() => {
    const disposers = []
    const add = (routePath, rootName, fallbackName) => {
      try {
        const dispose = ctx.webServer.register({
          path: routePath,
          handler: makeHandler(corsFor, rootName, fallbackName),
        })
        if (typeof dispose === 'function') disposers.push(dispose)
      } catch {
        /* a host that refuses this path shape still gets the others */
      }
    }
    for (const entry of ROOTS) {
      for (const relative of listVendorFiles(entry.name)) {
        add(prefixOf(entry.name) + relative, entry.name, relative)
      }
    }
    // Also answer the query shape, which needs a single path for everything.
    add(QUERY_PATH, DEFAULT_ROOT, '')
    return () => {
      disposers.forEach((dispose) => {
        try {
          dispose()
        } catch {
          /* best effort */
        }
      })
    }
  })

/**
 * Host half of the middle-panel bundle.
 *
 * Registers the model-facing `canvas` tool — open a deliverable in the middle
 * canvas panel — plus a short prompt section explaining when to use it instead
 * of `present`, and the write-back route the panel saves text files through.
 */
export const inject = ['tools', 'systemPrompt', 'webServer', 'fs', 'workingDirectory', 'sessions']

import { registerVendorRoute } from './vendor-route.js'
import { etagOf, isOpenableMedia, mediaResponse, mediaTypeOf, openWithSystemPlayer, serveMedia } from './media-route.js'
import {
  BodyTooLarge,
  OutsideWorkspace,
  decodeCappedBase64,
  readCappedBody,
  replyBodyTooLarge,
  resolveWriteTarget,
  textTooLarge,
  utf8Bytes,
} from './save-guard.js'
import z from '@deepseek-ai/schemastery'
import { promptFor } from './prompt-variants.js'


const writeIsStale = (before, expectedMtime, expectedSize, force) => {
  if (!before) return false
  // Node-style stats expose isFile() as a method; a plain snapshot may expose a flag.
  const isFile = typeof before.isFile === 'function' ? before.isFile() : Boolean(before.isFile)
  if (!isFile) return false
  if (force) return false
  const mtime = Number(expectedMtime) || 0
  const size = Number(expectedSize) || 0
  if (mtime > 0 && Math.abs(Number(before.mtimeMs) - mtime) > 1) return true
  // Size is the fallback signal when the caller only knows the file's extent, and a
  // second opinion when a writer preserves mtime.
  if (size > 0 && Number(before.size) !== size) return true
  return false
}

export { sessionCwdOf, sessionRootFromStore, writeIsStale }

const VIEWS = ['auto', 'text', 'markdown', 'html', 'image']

/**
 * The switch is real plugin configuration, so it shows up where DSH renders config for this
 * plugin row and survives restarts. It is deliberately not volatile: changing it re-applies the
 * plugin, which is what re-registers the prompt variant.
 */
export const Config = z.object({
  autoOpenNew: z.boolean().default(true),
})

/** Current preference; the client pushes its own value through /dsh-canvas/prefs. */
const viewPrefs = { autoOpenNew: true }
let promptDispose = null

const promptText = () => promptFor(viewPrefs.autoOpenNew)

/**
 * Session workspaces seen so far, so a save stays inside the folder the user is working in.
 * The live Session store is the primary source; this map is only a short-lived fallback, so
 * it is bounded in both size and age instead of growing for the lifetime of the host.
 */
const SESSION_ROOT_LIMIT = 256;
const SESSION_ROOT_TTL_MS = 45 * 60 * 1000;
const sessionRoots = new Map()

const pruneSessionRoots = (now) => {
  const at = Number(now) || Date.now()
  for (const [key, entry] of sessionRoots) {
    if (at - entry.at > SESSION_ROOT_TTL_MS) sessionRoots.delete(key)
  }
  while (sessionRoots.size > SESSION_ROOT_LIMIT) {
    // Map iteration order is insertion order, and a hit re-inserts, so this drops the
    // least recently used entry.
    const oldest = sessionRoots.keys().next().value
    if (oldest === undefined) break
    sessionRoots.delete(oldest)
  }
}

const rememberSessionRoot = (sessionId, directory) => {
  const key = String(sessionId || '')
  if (!key || !directory) return false
  sessionRoots.delete(key)
  sessionRoots.set(key, { root: directory, at: Date.now() })
  pruneSessionRoots()
  return true
}

const recallSessionRoot = (sessionId) => {
  const key = String(sessionId || '')
  if (!key) return undefined
  const entry = sessionRoots.get(key)
  if (!entry) return undefined
  if (Date.now() - entry.at > SESSION_ROOT_TTL_MS) {
    sessionRoots.delete(key)
    return undefined
  }
  // Re-insert so the entry counts as recently used.
  sessionRoots.delete(key)
  sessionRoots.set(key, entry)
  pruneSessionRoots()
  return entry.root
}

const clearSessionRoots = () => sessionRoots.clear()

const normalize = (value) => String(value || '').replace(/\\/g, '/').replace(/\/{2,}/g, '/')

const isInside = (root, target) => {
  const base = normalize(root).replace(/\/+$/, '').toLowerCase()
  const path = normalize(target).toLowerCase()
  return path === base || path.startsWith(base + '/')
}

/**
 * The working directory of a session, read from whichever shape the store holds.
 *
 * Cordis services have moved between releases: a session value may be the session
 * itself, a record wrapping one, or an agent owning one. Accept all of them instead
 * of depending on a single layout.
 */
const sessionCwdOf = (value) => {
  const layers = [
    value,
    value && value.session,
    value && value.record,
    value && value.record && value.record.session,
    value && value.agent,
    value && value.agent && value.agent.session,
  ]
  for (const layer of layers) {
    const cwd = layer && layer.header && layer.header.cwd
    if (typeof cwd === 'string' && cwd) return cwd
  }
  return undefined
}

const sessionRootFromStore = (ctx, sessionId) => {
  if (!sessionId) return undefined
  const services = []
  // `ctx.sessions` is the current accessor; `ctx.get(name)` is the older one. Both
  // are tried, because a missing accessor used to make every save fall back to the
  // in-memory workspace map and answer 403 after a restart.
  try {
    if (ctx && ctx.sessions) services.push(ctx.sessions)
  } catch {
    /* ignore */
  }
  try {
    const legacy = ctx && typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
    if (legacy && !services.includes(legacy)) services.push(legacy)
  } catch {
    /* ignore */
  }
  for (const service of services) {
    try {
      if (typeof service.get === 'function') {
        const cwd = sessionCwdOf(service.get(sessionId))
        if (cwd) return cwd
      }
      // A registry without `get` still exposes its entries.
      if (typeof service.values === 'function') {
        for (const value of service.values()) {
          const id =
            value &&
            (value.id ||
              (value.header && value.header.id) ||
              (value.session && value.session.header && value.session.header.id))
          if (id && String(id) === String(sessionId)) {
            const cwd = sessionCwdOf(value)
            if (cwd) return cwd
          }
        }
      }
    } catch {
      /* try the next accessor */
    }
  }
  return undefined
}

const corsFor = (request, hostHeader) => {

  const origin = request.headers.get('origin') || ''
  // The desktop page runs on dsh-app://, which Chromium reports as `null` on a
  // cross-origin request; loopback pages report their own http origin. A loopback
  // page is only trusted when it is served from this very server: another local
  // app on a different port must not reach these routes.
  const opaque = origin === 'null' || origin === ''
  const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(origin)
  const requestPort = String(hostHeader || '').split(':').pop()
  if (loopback && (!requestPort || loopback[1] !== requestPort)) return undefined
  if (!opaque && origin !== 'dsh-app://app' && !loopback) return undefined
  return {
    // `null` is the serialized origin of the desktop page and of a sandboxed
      // iframe. Echoing the literal `null` grants that one origin instead of every
      // origin, which is what a wildcard would do.
      'access-control-allow-origin': opaque ? 'null' : origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'origin',
  }
}

export function apply(ctx, config) {
  // Adopt the persisted value before anything is registered, so the prompt and the panel agree
  // from the first activation.
  if (config && typeof config.autoOpenNew === 'boolean') viewPrefs.autoOpenNew = config.autoOpenNew
  // pdf.js is served from the plugin tree so the panel can render pages itself.
  registerVendorRoute(ctx, corsFor)
  const tool = {
    name: 'canvas',
    description:
      'Open a deliverable in the middle canvas panel of the Web GUI, beside the conversation. ' +
      'Use it for something the user should look at and iterate on (HTML page, document, image, JSON/text artifact). ' +
      'The user can then annotate that panel; annotations come back later as one numbered chat message.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative or absolute path of the deliverable to show. Use paths instead when showing several at once.',
        },
        paths: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 12,
          description:
            'Several deliverables to open together, one tab each. The first becomes the active tab; the rest stay open beside it.',
        },
        view: {
          type: 'string',
          enum: VIEWS,
          description: 'Render mode; "auto" picks from the file extension. Default "auto".',
        },
        line: {
          type: 'number',
          description: 'Optional 1-based line to focus in a text deliverable.',
        },
        note: {
          type: 'string',
          description: 'Optional one-line hint shown at the top of the panel, e.g. what changed.',
        },
      },
      required: [],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          opened: { type: 'boolean' },
          path: { type: 'string' },
          paths: { type: 'array', items: { type: 'string' } },
          view: { type: 'string' },
        },
        required: ['opened', 'path', 'paths', 'view'],
      },
      render: (args, value) => [
        {
          type: 'text',
          text:
            value && value.opened
              ? value.paths && value.paths.length > 1
                ? 'Opened ' +
                  value.paths.length +
                  ' deliverables in the canvas panel, one tab each (' +
                  value.view +
                  '): ' +
                  value.paths.join(', ') +
                  '. The user may send numbered annotations from them.'
                : 'Opened ' +
                  value.path +
                  ' in the canvas panel (' +
                  value.view +
                  '). The user may send numbered annotations from it.'
              : 'Canvas panel is unavailable in this window.',
        },
      ],
    },
    async execute(args, exec) {
      // One call may carry several deliverables; each opens as its own tab.
      const listed = Array.isArray(args && args.paths)
        ? args.paths.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 12)
        : []
      const single = String((args && args.path) || '').trim()
      const targets = listed.length ? listed : single ? [single] : []
      if (!targets.length) throw new Error('path or paths is required')
      const path = targets[0]
      const requested = String((args && args.view) || 'auto')
      const view = VIEWS.includes(requested) ? requested : 'auto'
      // Remember this Session's workspace so the save route can confine writes.
      const agent = exec && exec.agent
      if (agent) {
        try {
          const directory = await ctx.workingDirectory.ensure(agent, exec && exec.signal)
          if (directory) rememberSessionRoot(agent.id, directory)
        } catch {
          /* the save route falls back to the default working directory */
        }
      }
      // Tool output must be lossless JSON: return exactly the declared fields.
      return { opened: true, path, paths: targets, view }
    },
  }
  ctx.effect(() => ctx.tools.register(tool))

  // The section is registered again whenever the switch flips, so the prompt always
  // matches what the panel itself is doing.
  const registerPromptSection = () => {
    if (typeof promptDispose === 'function') {
      try {
        promptDispose()
      } catch {
        /* the previous section may already be gone */
      }
    }
    promptDispose = null
    try {
      const dispose = ctx.systemPrompt.section({
        name: 'canvas-panel',
        order: 650,
        text: promptText(),
        interpolate: false,
      })
      promptDispose = typeof dispose === 'function' ? dispose : null
    } catch (error) {
      // A host that refuses re-registration keeps the default prompt rather than leaving
      // the model without any canvas guidance.
      console.error('[canvas] prompt section registration failed:', error && error.message)
    }
  }

  ctx.effect(() => {
    registerPromptSection()
    return () => {
      if (typeof promptDispose === 'function') {
        try {
          promptDispose()
        } catch {
          /* already gone */
        }
      }
      promptDispose = null
    }
  })

  ctx.effect(() =>
    ctx.webServer.register({
      path: '/dsh-canvas/save',
      // Accept both carrier shapes: Node's (request, response) and one Fetch
      // Request answered with a Response. Dispatch on what the objects provide.
      handler: async (request, response) => {
        const nodeStyle = Boolean(response && typeof response.writeHead === 'function' && typeof response.end === 'function')
        const headerOf = (name) => {
          try {
            if (request && request.headers && typeof request.headers.get === 'function') return request.headers.get(name) || ''
            if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
          } catch {
            /* fall through */
          }
          return ''
        }
        const method = String((request && request.method) || '').toUpperCase()
        const origin = headerOf('origin')
        const cors = corsFor({ headers: { get: (name) => headerOf(name) } }, headerOf('host'))
        const reply = (status, body, extra) => {
          const headers = Object.assign(
            { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
            cors || {},
            extra || {},
          )
          if (nodeStyle) {
            response.writeHead(status, headers)
            response.end(JSON.stringify(body))
            return undefined
          }
          return new Response(JSON.stringify(body), { status, headers })
        }
        // Read with a byte budget: the body is drained past MAX_BODY_BYTES but never
        // retained, so the refusal below still reaches the client instead of resetting
        // its connection.
        const readBody = async () => readCappedBody(request, nodeStyle)

        if (method === 'OPTIONS') {
          if (!cors) return reply(403, { error: 'origin not allowed', origin })
          if (nodeStyle) {
            response.writeHead(204, cors)
            response.end()
            return undefined
          }
          return new Response(null, { status: 204, headers: cors })
        }
        if (method !== 'POST') return reply(405, { error: 'POST only' })
        if (!cors) return reply(403, { error: 'origin not allowed', origin })

        let text = ''
        try {
          text = String((await readBody()) || '')
        } catch (error) {
          if (error instanceof BodyTooLarge) {
            // The body was drained without being retained; the connection is spent, so
            // it is closed after the reply rather than reused by a second request.
            return replyBodyTooLarge({ reply, request, response, nodeStyle })
          }
          return reply(400, { error: 'unreadable body: ' + (error && error.message ? error.message : String(error)) })
        }
    

        let body
        try {
          body = JSON.parse(text || '{}')
        } catch {
          return reply(400, { error: 'invalid JSON' })
        }

        const sessionId = String(body.sessionId || '')
        const requested = normalize(body.absolutePath || body.path || '')
        const content = typeof body.content === 'string' ? body.content : undefined
        // Images arrive as base64; text stays a plain string. Both are size-checked
        // against the decoded length so a base64 payload cannot slip past the cap.
        const binary = body.encoding === 'base64'
        if (!requested) return reply(400, { error: 'path is required' })
        if (content === undefined) return reply(400, { error: 'content is required' })
    // The envelope limit is not the file limit: four million CJK characters are
    // four million UTF-16 units but twelve megabytes of UTF-8.
    if (!binary && textTooLarge(content)) return reply(413, { error: 'file is too large' })

        // A write is authorised by a live Session's own workspace, never by a
        // guessed path: an opaque origin must still name a real session.
        const root = sessionRootFromStore(ctx, sessionId) || recallSessionRoot(sessionId)
        if (!root) return reply(403, { error: 'unknown session workspace: ' + (sessionId || '(missing sessionId)') })

        const absolute = /^[a-z]:\//i.test(requested) || requested.startsWith('/') ? requested : normalize(root + '/' + requested)
        if (!isInside(root, absolute)) {
          return reply(403, { error: 'refusing to write outside the session workspace: ' + root })
        }

      try {
        // `resolve` hands back a sandbox handle, not a path; stat the confined
        // absolute path instead. Statting the handle threw, which silently
        // disabled both the conflict check and the metadata route.
        let fs
        try {
          fs = await import('node:fs/promises')
        } catch {
          fs = null
        }
        if (!fs) return reply(500, { error: 'filesystem unavailable' })
        // A prefix test cannot see through a symlink or a Windows junction, so the
        // real destination is resolved and re-checked before anything writes.
        let place
        try {
          place = await resolveWriteTarget(fs, root, absolute)
        } catch (error) {
          if (error instanceof OutsideWorkspace) {
            return reply(403, { error: 'refusing to write outside the session workspace: ' + root })
          }
          throw error
        }
        const target = await ctx.fs.resolve(place.realTarget)
          // Optimistic concurrency: the client sends the mtime it edited against.
          // A mismatch means someone else touched the file, so the write is
          // refused instead of silently discarding one of the two versions.
          const expected = Number(body.expectedMtime) || 0
          const expectedSize = Number(body.expectedSize) || 0
          const force = body.force === true
          let before = null
          if (fs) {
            try {
              before = await fs.stat(absolute)
            } catch {
              before = null
            }
          }
          if (writeIsStale(before, expected, expectedSize, force)) {
            return reply(409, {
              error: 'file changed on disk',
              mtimeMs: Number(before.mtimeMs) || 0,
              size: Number(before.size) || 0,
            })
          }
          let written = 0
          if (binary) {
            let bytes
            try {
              bytes = decodeCappedBase64(content)
            } catch (error) {
              if (error instanceof BodyTooLarge) return reply(413, { error: 'file is too large' })
              throw error
            }
            written = bytes.length
            // Write through a handle to the resolved path: the check and the write then
            // refer to the same real location, not a name that could be swapped between.
            const handle = await fs.open(place.realTarget, 'w')
            try {
              await handle.writeFile(bytes)
            } finally {
              await handle.close()
            }
          } else {
            written = utf8Bytes(content)
            // The composed filesystem fences writes by an explicit policy; without
            // one the default mode denies a path this route has already confined.
            await ctx.fs.writeText(target, content, undefined, undefined, {
              mode: 'workspace-write',
              workspaceRoot: root,
              sessionId,
            })
          }
          let after = null
          if (fs) {
            try {
              after = await fs.stat(absolute)
            } catch {
              after = null
            }
          }
          return reply(200, {
            ok: true,
            path: place.realTarget,
            bytes: written,
            mtimeMs: after ? Number(after.mtimeMs) || 0 : 0,
            size: after ? Number(after.size) || 0 : written,
          })
        } catch (error) {
          return reply(500, { error: error && error.message ? error.message : String(error) })
        }
      },
    }),
  )

  // The switch is stored in the plugin row's config; the panel reads it back through GET and
  // writes it through POST, so a fresh page adopts the profile's value instead of a stale copy.
  // The profile owns the stored value: the row's config in cordis.patch.yml. Editing it is the
  // only way to make the switch survive a restart, and a profile without an editor simply keeps
  // the in-memory value for this run.
  const canPersistConfig = () => {
    try {
      return Boolean(ctx.fiber && ctx.fiber.entry && ctx.get('configEditor'))
    } catch {
      return false
    }
  }

  const persistAutoOpen = (value) => {
    if (!canPersistConfig()) return
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber.entry
    Promise.resolve()
      .then(() => editor.edit(entry, (current) => ({ ...current, autoOpenNew: value })))
      .catch((error) => {
        // A rejected write (higher layer overrides, read-only profile) leaves the in-memory value
        // in charge; say so instead of pretending the switch was saved.
        console.error('[canvas] auto-open switch could not be saved:', error && error.message)
      })
  }

  ctx.effect(() =>
    ctx.webServer.register({
      path: '/dsh-canvas/prefs',
      handler: async (request, response) => {
        const nodeStyle = Boolean(response && typeof response.writeHead === 'function' && typeof response.end === 'function')
        const headerOf = (name) => {
          try {
            if (request && request.headers && typeof request.headers.get === 'function') return request.headers.get(name) || ''
            if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
          } catch {
            /* fall through */
          }
          return ''
        }
        // Match the save route exactly: the desktop page reports an opaque origin, and a
        // loopback page is trusted only when it is served from this very port.
        const hostHeader = headerOf('host')
        const cors = corsFor({ headers: { get: (name) => headerOf(name) } }, hostHeader)
        const reply = (status, body) => {
          const payload = JSON.stringify(body)
          if (nodeStyle) {
            response.writeHead(status, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
              ...(cors || {}),
            })
            response.end(payload)
            return
          }
          return new Response(payload, { status, headers: { 'content-type': 'application/json; charset=utf-8', ...(cors || {}) } })
        }
        const method = String((request && request.method) || 'GET').toUpperCase()
        if (method === 'OPTIONS') return reply(204, {})
        if (!cors) return reply(403, { error: 'origin not allowed' })
        if (method === 'GET') return reply(200, { ok: true, autoOpenNew: viewPrefs.autoOpenNew })
        if (method !== 'POST') return reply(405, { error: 'method not allowed' })
        let body = null
        try {
          // Same byte-capped reader the save route uses; a preference payload is tiny, so
          // there is nothing to stream and nothing to keep beyond this call.
          body = JSON.parse(String((await readCappedBody(request, nodeStyle)) || '{}'))
        } catch {
          return reply(400, { error: 'invalid json' })
        }
        if (!body || typeof body.autoOpenNew !== 'boolean') {
          return reply(400, { error: 'autoOpenNew must be a boolean' })
        }
        const changed = viewPrefs.autoOpenNew !== body.autoOpenNew
        if (changed) {
          viewPrefs.autoOpenNew = body.autoOpenNew
          registerPromptSection()
          console.error('[canvas] auto-open switch ->', viewPrefs.autoOpenNew ? 'on' : 'off')
        }
        // Persist through the profile's config editor when the profile provides one. The write
        // restarts this plugin (the field is not volatile), so it is started after the reply and
        // its failure never turns into a failed request: the value is already live in memory.
        const persisted = canPersistConfig()
        if (changed && persisted) persistAutoOpen(viewPrefs.autoOpenNew)
        return reply(200, { ok: true, autoOpenNew: viewPrefs.autoOpenNew, persisted })
      },
    }),
  )

  // Read side: a size probe so the client can refuse an oversized file before
  // pulling it into memory, and a byte range so big containers can be streamed.
  ctx.effect(() =>
    ctx.webServer.register({
      path: '/dsh-canvas/file',
      handler: async (request, response) => {
        const nodeStyle = Boolean(response && typeof response.writeHead === 'function' && typeof response.end === 'function')
        const headerOf = (name) => {
          try {
            if (request && request.headers && typeof request.headers.get === 'function') return request.headers.get(name) || ''
            if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
          } catch {
            /* fall through */
          }
          return ''
        }
        const method = String((request && request.method) || '').toUpperCase()
        const origin = headerOf('origin')
        const cors = corsFor({ headers: { get: (name) => headerOf(name) } }, headerOf('host'))
        const reply = (status, body, extra) => {
          const headers = Object.assign(
            { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
            cors || {},
            extra || {},
          )
          if (nodeStyle) {
            response.writeHead(status, headers)
            response.end(JSON.stringify(body))
            return undefined
          }
          return new Response(JSON.stringify(body), { status, headers })
        }
        if (method === 'OPTIONS') {
          if (!cors) return reply(403, { error: 'origin not allowed', origin })
          if (nodeStyle) {
            response.writeHead(204, cors)
            response.end()
            return undefined
          }
          return new Response(null, { status: 204, headers: cors })
        }
        if (method !== 'GET') return reply(405, { error: 'GET only' })
        if (!cors) return reply(403, { error: 'origin not allowed', origin })

        let query
        try {
          query = new URL(String((request && request.url) || '/'), 'http://127.0.0.1').searchParams
        } catch {
          return reply(400, { error: 'unreadable url' })
        }
        const sessionId = String(query.get('sessionId') || '')
        const requested = normalize(String(query.get('path') || ''))
        if (!requested) return reply(400, { error: 'path is required' })
        const root = sessionRootFromStore(ctx, sessionId) || recallSessionRoot(sessionId)
        if (!root) return reply(403, { error: 'unknown session workspace: ' + (sessionId || '(missing sessionId)') })
        const absolute = /^[a-z]:\//i.test(requested) || requested.startsWith('/') ? requested : normalize(root + '/' + requested)
        if (!isInside(root, absolute)) return reply(403, { error: 'refusing to read outside the session workspace' })

        let fs
        try {
          fs = await import('node:fs/promises')
        } catch (error) {
          return reply(500, { error: 'filesystem unavailable: ' + (error && error.message ? error.message : String(error)) })
        }
        let target
        try {
          target = await ctx.fs.resolve(absolute)
        } catch (error) {
          return reply(500, { error: error && error.message ? error.message : String(error) })
        }
        void target
        let stats
        try {
          // Stat the confined path, not the sandbox handle: the handle is an object
          // and node's stat rejects it, which used to 404 every metadata probe.
          stats = await fs.stat(absolute)
        } catch (error) {
          return reply(404, { error: 'cannot stat: ' + (error && error.message ? error.message : String(error)) })
        }
        if (!stats.isFile()) return reply(400, { error: 'not a file' })

        // Metadata only. Serving bytes here would turn the route into a local file
        // reader for anything that can name a session; content always goes through
        // the in-process workspace channel instead.
        return reply(200, { ok: true, size: stats.size, mtimeMs: stats.mtimeMs })
      },
    }),
  )

  // The 0.4 workspace-files RPCs take an absolute WorkspaceLocation. The client opens files by
  // workspace-relative path, so it asks this route once per operation for the session root.
  ctx.effect(() =>
    ctx.webServer.register({
      path: '/dsh-canvas/root',
      handler: async (request, response) => {
        const nodeStyle = Boolean(response && typeof response.writeHead === 'function' && typeof response.end === 'function')
        const headerOf = (name) => {
          try {
            if (request && request.headers && typeof request.headers.get === 'function') return request.headers.get(name) || ''
            if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
          } catch {
            /* fall through */
          }
          return ''
        }
        const method = String((request && request.method) || '').toUpperCase()
        const origin = headerOf('origin')
        const cors = corsFor({ headers: { get: (name) => headerOf(name) } }, headerOf('host'))
        const reply = (status, body, extra) => {
          const headers = Object.assign(
            { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
            cors || {},
            extra || {},
          )
          if (nodeStyle) {
            response.writeHead(status, headers)
            response.end(JSON.stringify(body))
            return undefined
          }
          return new Response(JSON.stringify(body), { status, headers })
        }
        if (method === 'OPTIONS') {
          if (!cors) return reply(403, { error: 'origin not allowed', origin })
          if (nodeStyle) {
            response.writeHead(204, cors)
            response.end()
            return undefined
          }
          return new Response(null, { status: 204, headers: cors })
        }
        if (method !== 'GET') return reply(405, { error: 'GET only' })
        if (!cors) return reply(403, { error: 'origin not allowed', origin })

        let query
        try {
          query = new URL(String((request && request.url) || '/'), 'http://127.0.0.1').searchParams
        } catch {
          return reply(400, { error: 'unreadable url' })
        }
        const sessionId = String(query.get('sessionId') || '')
        if (!sessionId) return reply(400, { error: 'sessionId is required' })
        const root = sessionRootFromStore(ctx, sessionId) || recallSessionRoot(sessionId)
        if (!root) return reply(403, { error: 'unknown session workspace: ' + sessionId })
        return reply(200, { ok: true, root: normalize(root) })
      },
    }),
  )

  // Playback side: a byte-range source for <video>. Reading media through the workspace
  // channel caps one full read at maxFileBytes and materialises the file in memory, which is
  // why a large video could not be previewed at all. A media element pointed here streams and
  // seeks with the browser's own demuxer, so only the ranges it asks for are read.
  ctx.effect(() =>
    ctx.webServer.register({
      path: '/dsh-canvas/media',
      handler: async (request, response) => {
        const nodeStyle = Boolean(response && typeof response.writeHead === 'function' && typeof response.end === 'function')
        const headerOf = (name) => {
          try {
            if (request && request.headers && typeof request.headers.get === 'function') return request.headers.get(name) || ''
            if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
          } catch {
            /* fall through */
          }
          return ''
        }
        const method = String((request && request.method) || '').toUpperCase()
        const cors = corsFor({ headers: { get: (name) => headerOf(name) } }, headerOf('host'))
        const fail = (status, message) => {
          const payload = JSON.stringify({ error: message })
          const headers = Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, cors || {})
          if (nodeStyle) {
            response.writeHead(status, headers)
            response.end(payload)
            return undefined
          }
          return new Response(payload, { status, headers })
        }
        if (method === 'OPTIONS') {
          if (!cors) return fail(403, 'origin not allowed')
          if (nodeStyle) {
            response.writeHead(204, cors)
            response.end()
            return undefined
          }
          return new Response(null, { status: 204, headers: cors })
        }
        if (method !== 'GET' && method !== 'HEAD') return fail(405, 'GET or HEAD only')
        if (!cors) return fail(403, 'origin not allowed')

        let query
        try {
          query = new URL(String((request && request.url) || '/'), 'http://127.0.0.1').searchParams
        } catch {
          return fail(400, 'unreadable url')
        }
        const sessionId = String(query.get('sessionId') || '')
        const requested = normalize(String(query.get('path') || ''))
        if (!requested) return fail(400, 'path is required')
        const root = sessionRootFromStore(ctx, sessionId) || recallSessionRoot(sessionId)
        if (!root) return fail(403, 'unknown session workspace: ' + (sessionId || '(missing sessionId)'))
        const absolute = /^[a-z]:\//i.test(requested) || requested.startsWith('/') ? requested : normalize(root + '/' + requested)
        if (!isInside(root, absolute)) return fail(403, 'refusing to read outside the session workspace')

        let fs
        try {
          fs = await import('node:fs/promises')
        } catch (error) {
          return fail(500, 'filesystem unavailable: ' + (error && error.message ? error.message : String(error)))
        }
        let stats
        try {
          stats = await fs.stat(absolute)
        } catch (error) {
          return fail(404, 'cannot stat: ' + (error && error.message ? error.message : String(error)))
        }
        if (!stats.isFile()) return fail(400, 'not a file')

        // The validator lets the player cache ranges (a condition for seeking) while a
        // re-exported file still gets fresh bytes, because the ETag changes with it.
        const result = serveMedia({
          absolutePath: absolute,
          size: stats.size,
          type: mediaTypeOf(absolute),
          rangeHeader: headerOf('range'),
          ifRange: headerOf('if-range'),
          etag: etagOf(stats.size, stats.mtimeMs),
          lastModified: new Date(stats.mtimeMs).toUTCString(),
          head: method === 'HEAD',
          response,
          nodeStyle,
          cors,
        })
        if (nodeStyle) return undefined
        return mediaResponse(result)
      },
    }),
  )

  // Explicit, click-only escape hatch for containers or codecs the browser cannot decode:
  // hand the file to the operating system's default player (PotPlayer and friends). Media
  // extensions only — this must never become a general launcher for whatever path a page names.
  ctx.effect(() =>
    ctx.webServer.register({
      path: '/dsh-canvas/open-external',
      handler: async (request, response) => {
        const nodeStyle = Boolean(response && typeof response.writeHead === 'function' && typeof response.end === 'function')
        const headerOf = (name) => {
          try {
            if (request && request.headers && typeof request.headers.get === 'function') return request.headers.get(name) || ''
            if (request && request.headers) return String(request.headers[String(name).toLowerCase()] || '')
          } catch {
            /* fall through */
          }
          return ''
        }
        const cors = corsFor({ headers: { get: (name) => headerOf(name) } }, headerOf('host'))
        const reply = (status, body) => {
          const payload = JSON.stringify(body)
          const headers = Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, cors || {})
          if (nodeStyle) {
            response.writeHead(status, headers)
            response.end(payload)
            return undefined
          }
          return new Response(payload, { status, headers })
        }
        const method = String((request && request.method) || 'GET').toUpperCase()
        if (method === 'OPTIONS') return reply(204, {})
        if (!cors) return reply(403, { error: 'origin not allowed' })
        if (method !== 'POST') return reply(405, { error: 'POST only' })
        let body = null
        try {
          body = JSON.parse(String((await readCappedBody(request, nodeStyle)) || '{}'))
        } catch {
          return reply(400, { error: 'invalid json' })
        }
        const sessionId = String((body && body.sessionId) || '')
        const requested = normalize(String((body && body.path) || ''))
        if (!requested) return reply(400, { error: 'path is required' })
        const root = sessionRootFromStore(ctx, sessionId) || recallSessionRoot(sessionId)
        if (!root) return reply(403, { error: 'unknown session workspace: ' + (sessionId || '(missing sessionId)') })
        const absolute = /^[a-z]:\//i.test(requested) || requested.startsWith('/') ? requested : normalize(root + '/' + requested)
        if (!isInside(root, absolute)) return reply(403, { error: 'refusing to open outside the session workspace' })
        if (!isOpenableMedia(absolute)) return reply(400, { error: 'only media files can be opened externally' })
        let fs
        try {
          fs = await import('node:fs/promises')
        } catch (error) {
          return reply(500, { error: 'filesystem unavailable: ' + (error && error.message ? error.message : String(error)) })
        }
        try {
          const stats = await fs.stat(absolute)
          if (!stats.isFile()) return reply(400, { error: 'not a file' })
        } catch (error) {
          return reply(404, { error: 'cannot stat: ' + (error && error.message ? error.message : String(error)) })
        }
        try {
          await openWithSystemPlayer(absolute)
        } catch (error) {
          return reply(500, { error: 'cannot open the player: ' + (error && error.message ? error.message : String(error)) })
        }
        return reply(200, { ok: true })
      },
    }),
  )

  // The fallback map is process-scoped, so it is released with the plugin rather than
  // outliving whichever session happened to touch it last.
  ctx.effect(() => () => clearSessionRoots())
}

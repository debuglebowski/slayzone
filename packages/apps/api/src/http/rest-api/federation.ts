import { Readable } from 'node:stream'
import type { Express, Request, Response } from 'express'
import type { FederationHub, FederationHubCredential } from '@slayzone/platform/hub-registry'
import { getAuthGate } from '@slayzone/trpc-server'
import { getAppDeps } from '../../app-deps'

/**
 * `slay` on every hub the desktop app is connected to.
 *
 * Only the desktop app knows its hubs and holds a sign-in for each (main process,
 * safeStorage). It hands them to this hub — its own local hub — over the desktop
 * bridge (`AppDeps.federationHubs`), and these routes let the CLI use them:
 *
 *   GET  /api/federation/hubs                 the app's hubs (no credentials)
 *   ANY  /api/federation/hubs/:hubId/<path>   `<path>` on that hub, as the app's
 *                                             sign-in there
 *
 * A forwarded call is that hub's own REST call, authorized by that hub as the
 * account the app signed in with — its project access rules apply unchanged.
 *
 * WHAT MAY CROSS. Task data only ({@link federationForwardAllowed}): projects,
 * tasks, tags, templates, artifacts, views, transfers. Nothing that runs code on
 * the other hub's computers (terminals, agents, chat, processes, the browser,
 * worktrees, automations) and nothing that drives its UI (panels, layout, tabs).
 * An agent in a task here may read and edit tasks there, never act there.
 *
 * WHERE. Only on a hub without login — the desktop app's own hub, with one trusted
 * operator. On a hub with login, several accounts reach these routes, and the app's
 * sign-ins belong to one person: refused.
 */

const PREFIX = '/api/federation/hubs/'

type Rule = { methods: readonly string[] | '*'; path: RegExp }

const READ = ['GET'] as const
const ANY = '*' as const

/** Task-level writes on a task (`/api/tasks/:id/<sub>`). Not worktree, layout,
 *  panels, controller or reset-conversation: those act on a computer or the UI. */
const TASK_SUBROUTES =
  'archive|unarchive|done|triage|snooze|subtasks|blockers|blocking|blocked|tags|findings(?:/[^/]+/move)?|reports|progress|artifacts|move|copy'

const RULES: readonly Rule[] = [
  { methods: READ, path: /^\/api\/projects(?:\/[^/]+)?$/ },
  { methods: READ, path: /^\/api\/computers$/ },
  { methods: ANY, path: /^\/api\/tasks(?:\/[^/]+)?$/ },
  { methods: ANY, path: new RegExp(`^/api/tasks/[^/]+/(?:${TASK_SUBROUTES})$`) },
  {
    methods: ANY,
    path: /^\/api\/(?:task-moves|tags|templates|artifacts|artifact-folders|views)(?:\/.*)?$/
  }
]

/** Whether `METHOD path` (path without query) may be forwarded to another hub. */
export function federationForwardAllowed(method: string, path: string): boolean {
  const m = method.toUpperCase()
  return RULES.some(
    (rule) => (rule.methods === ANY || rule.methods.includes(m)) && rule.path.test(path)
  )
}

/** The app's hubs, or null where no desktop app sits above this hub. */
async function hubCredentials(): Promise<FederationHubCredential[] | null> {
  try {
    const hubs = await getAppDeps().federationHubs()
    return hubs.length > 0 ? hubs : null
  } catch {
    return null
  }
}

function refuse(res: Response, status: number, error: string): void {
  res.status(status).json({ ok: false, error })
}

/** Login on → several accounts → the app's sign-ins are not theirs to use. */
function refusedForLogin(res: Response): boolean {
  if (!getAuthGate()) return false
  refuse(res, 403, 'Reaching other hubs is only available on the desktop app’s own hub.')
  return true
}

/** Request headers worth carrying to the other hub. Never this hop's credential. */
const FORWARD_REQUEST_HEADERS = ['content-type', 'accept', 'last-event-id', 'x-slayzone-caller']
/** Response headers worth carrying back. Not length/encoding: fetch already decoded. */
const FORWARD_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'cache-control']

/** `<path>?<query>` after `/api/federation/hubs/<hubId>`, exactly as the caller sent it. */
export function forwardedPathOf(originalUrl: string): string | null {
  if (!originalUrl.startsWith(PREFIX)) return null
  const slash = originalUrl.indexOf('/', PREFIX.length)
  return slash === -1 ? null : originalUrl.slice(slash)
}

// A pooled connection can disappear between CLI reads. Bound the wait for
// headers on single-task GETs only. Once a response starts, the caller owns
// its stream and the timer must no longer be able to interrupt it.
async function readTask(
  url: string,
  headers: Headers,
  signal: AbortSignal
): Promise<globalThis.Response> {
  const attempt = async (ms: number) => {
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), ms)
    try {
      return await fetch(url, { headers, signal: AbortSignal.any([signal, deadline.signal]) })
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    return await attempt(1_000)
  } catch (error) {
    if (signal.aborted) throw error
    return attempt(5_000)
  }
}

async function forward(req: Request, res: Response): Promise<void> {
  if (refusedForLogin(res)) return
  const hubs = await hubCredentials()
  if (!hubs) {
    refuse(res, 404, 'No other hubs: this hub is not the desktop app’s.')
    return
  }
  const hub = hubs.find((h) => h.id === req.params.hubId)
  if (!hub) {
    refuse(res, 404, `The app is not connected to hub "${req.params.hubId}".`)
    return
  }
  if (!hub.origin) {
    // The local hub: the CLI addresses it directly, never through itself.
    refuse(res, 400, `"${hub.label}" is this hub — call it directly.`)
    return
  }
  const forwarded = forwardedPathOf(req.originalUrl)
  if (!forwarded) {
    refuse(res, 404, 'Not found')
    return
  }
  const path = forwarded.split('?')[0]
  if (!federationForwardAllowed(req.method, path)) {
    refuse(
      res,
      403,
      `${req.method} ${path} is not available on another hub: only task data crosses hubs ` +
        '(projects, tasks, tags, templates, artifacts, views). Terminals, agents, chat, ' +
        'processes and the browser stay with the hub that owns them.'
    )
    return
  }
  if (!hub.token) {
    refuse(res, 401, `Not signed in to "${hub.label}". Sign in to it in the SlayZone app.`)
    return
  }

  const headers = new Headers({ authorization: `Bearer ${hub.token}` })
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = req.headers[name]
    if (typeof value === 'string') headers.set(name, value)
  }
  let body: BodyInit | undefined
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // A JSON body was already parsed by the REST stack; anything else (artifact
    // bytes) is still the raw request stream.
    body = req.is('application/json')
      ? JSON.stringify(req.body ?? {})
      : (Readable.toWeb(req) as unknown as ReadableStream<Uint8Array>)
  }

  const abort = new AbortController()
  res.once('close', () => abort.abort())
  if (res.destroyed) return
  const url = `${hub.origin}${forwarded}`
  let upstream: globalThis.Response
  try {
    const taskDetail =
      req.method === 'GET' && /^\/api\/tasks\/[^/]+$/.test(path) && path !== '/api/tasks/search'
    upstream = taskDetail
      ? await readTask(url, headers, abort.signal)
      : await fetch(url, {
          method: req.method,
          headers,
          body,
          signal: abort.signal,
          // Required by undici for a stream body.
          ...(body instanceof ReadableStream ? { duplex: 'half' } : {})
        } as RequestInit)
  } catch {
    if (!abort.signal.aborted && !res.headersSent)
      refuse(res, 502, `Could not reach hub "${hub.label}" (${hub.origin}).`)
    return
  }
  if (upstream.status === 401) {
    refuse(res, 401, `The app’s sign-in to "${hub.label}" has expired. Sign in again in the app.`)
    return
  }
  res.status(upstream.status)
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) res.setHeader(name, value)
  }
  if (!upstream.body) {
    res.end()
    return
  }
  Readable.fromWeb(upstream.body as never)
    .on('error', () => res.destroy())
    .pipe(res)
}

export function registerFederationRoutes(app: Express): void {
  app.get('/api/federation/hubs', async (_req, res) => {
    if (refusedForLogin(res)) return
    const hubs = (await hubCredentials()) ?? []
    const data: FederationHub[] = hubs.map((h) => ({
      id: h.id,
      kind: h.kind,
      label: h.label,
      origin: h.origin,
      signedIn: h.kind === 'local' || h.token !== null
    }))
    res.json({ ok: true, data })
  })
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    app[method]('/api/federation/hubs/:hubId/*rest', (req, res) => {
      void forward(req, res)
    })
  }
}

import { readBootstrapOwner } from '@slayzone/platform/hub-owner-file'
import { probeLocalHub } from './local-hub'
import { isTaskTerminal, resolveTaskCommandTarget, setHubOverride } from './hub-config'
import { entityRefOf, findOwningHub, holdsEntity, setChosenHub } from './federation'
import { AGENT_CALLER, CALLER_HEADER } from '@slayzone/task-contracts/caller'

interface ApiTarget {
  baseUrl: string
  token: string | null
  hub: boolean
  relay?: boolean
}

/**
 * Hub when configured (`--hub`, env, or — outside a task terminal — the stored
 * target; see hub-config.ts), otherwise the local app.
 *
 * Both channels are DB-free. An explicitly configured hub is read from env/file;
 * the local app is found by probing its fixed per-channel port — one loopback
 * `/health`, no storage path derived, nothing that can go stale. The CLI used to
 * read `settings.server_port` out of SQLite here, which is what forced it to know
 * the app's on-disk layout and made a plain shell break whenever that layout moved.
 *
 * A hub that is configured but unreachable is NOT silently downgraded to the local
 * app: the caller named a target, and quietly acting on a different one would apply
 * their command to the wrong data.
 */
async function resolveTarget(): Promise<ApiTarget> {
  const hub = resolveTaskCommandTarget()
  if (hub)
    return { baseUrl: hub.baseUrl, token: hub.token, hub: true, relay: hub.source === 'relay' }
  // A task terminal with no address belongs to the app whose root it names, and the
  // probe below checks exactly that. With no root either, nothing can tell the app
  // that spawned it from any other: refuse rather than act on a guess. (Every app
  // that spawns task terminals sets SLAYZONE_ROOT; this is a terminal that lost it.)
  if (isTaskTerminal() && !process.env.SLAYZONE_ROOT?.trim()) {
    console.error(
      'This is a task terminal (SLAYZONE_TASK_ID is set), but it does not say which app\n' +
        'spawned it: neither SLAYZONE_HUB_ADDRESS nor SLAYZONE_ROOT is set. Refusing to guess.\n' +
        'Open a new terminal from the app, or name the hub with `slay --hub <name|port>`.'
    )
    process.exit(1)
  }
  return resolveLocalTarget()
}

async function resolveLocalTarget(): Promise<ApiTarget> {
  const probe = await probeLocalHub()
  if (probe.kind === 'foreign') {
    // Same rule as the configured-hub case above, applied to the probe: a hub
    // answered, but not ours. Acting on it would write to another install's data.
    console.error(
      `Refusing to act on the SlayZone app at 127.0.0.1:${probe.port}: it serves\n` +
        `  ${probe.root}\n` +
        `but this shell belongs to\n` +
        `  ${probe.expected}\n` +
        'Set SLAYZONE_HUB_ADDRESS to the intended app, or run from a shell that belongs to it.'
    )
    process.exit(1)
  }
  if (probe.kind === 'absent') {
    console.error('SlayZone server port not found. Is the app running?')
    process.exit(1)
  }
  // A hub that requires login (`/health` reports `authRequired`) requires a
  // bearer from every caller — plain loopback is no longer enough. `probeLocalHub`
  // found this hub with no configured target, meaning no env var and no
  // `cli-hub-target.json` — the only remaining credential a co-located `slay` can
  // hold is the hub's own bootstrap owner file. Reading it is additive: a hub with
  // login off (the desktop app's) reports `authRequired: false`, so this resolves to
  // the pre-existing `token: null` behavior. What the hub was started by does not
  // matter; only what it asks of its callers does.
  const ownerToken = probe.authRequired ? (await readBootstrapOwner(probe.root))?.token : null
  return { baseUrl: `http://127.0.0.1:${probe.port}`, token: ownerToken ?? null, hub: false }
}

/**
 * The bearer, and from a task terminal the caller marker (`x-slayzone-caller:
 * agent`): the request comes from an agent session. Routes that honour the user's
 * agent preferences read it (`agent_may_change_layout`). A marker, not a credential.
 */
function withAuth(init: RequestInit | undefined, token: string | null): RequestInit | undefined {
  const agent = isTaskTerminal()
  if (!token && !agent) return init
  const headers = new Headers(init?.headers)
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`)
  if (agent) headers.set(CALLER_HEADER, AGENT_CALLER)
  return { ...init, headers }
}

/** The caller marker {@link withAuth} adds, without a credential: for a request
 *  that carries its own (federation.ts's probes of other hubs). */
export function callerHeaders(): Headers {
  return new Headers(withAuth(undefined, null)?.headers)
}

function connectError(target: ApiTarget): never {
  if (target.relay) {
    console.error(
      'Task CLI relay is unavailable. Check the computer connection and open a new task terminal.'
    )
  } else if (target.hub) {
    console.error(`Could not connect to SlayZone hub at ${target.baseUrl}.`)
  } else {
    console.error('SlayZone is not running (could not connect to app).')
  }
  process.exit(1)
}

/** A JSON request body, for judging what a request names. */
function bodyOf(init?: RequestInit): unknown {
  if (typeof init?.body !== 'string') return undefined
  try {
    return JSON.parse(init.body)
  } catch {
    return undefined
  }
}

/**
 * The task or project `path` names may live on another hub the desktop app is
 * connected to (federation.ts). When the current hub does not have it and exactly
 * one other hub does, point the rest of this invocation at that hub and return its
 * target; several → refuse, naming them. Null: stay (no app, `--hub` given, the
 * current hub has it, or no hub has it).
 */
async function routeToOwningHub(path: string, body: unknown): Promise<ApiTarget | null> {
  if (resolveTaskCommandTarget()?.source === 'flag') return null
  const entity = entityRefOf(path, body)
  if (!entity) return null
  const current = await resolveTarget()
  const probeHeaders = callerHeaders()
  const lookup = await findOwningHub(entity, current, probeHeaders)
  if (lookup.kind === 'ambiguous') {
    console.error(
      `${entity.kind === 'task' ? 'Task' : 'Project'} "${entity.ref}" is on several hubs: ` +
        `${lookup.hubs.map((h) => h.label).join(', ')}.\n` +
        'Pick one: slay --hub <label> …'
    )
    process.exit(1)
  }
  if (lookup.kind === 'none') return null
  setHubOverride(lookup.target)
  setChosenHub(lookup.hub)
  console.error(`(${entity.kind} ${entity.ref} is on hub "${lookup.hub.label}")`)
  return resolveTarget()
}

async function send(target: ApiTarget, path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${target.baseUrl}${path}`, withAuth(init, target.token))
  } catch {
    connectError(target)
  }
}

/**
 * Send, and on a 404 retry once on the hub that holds what the request names.
 * Only for a body that can be sent twice (none, or a string): a 404 is the hub's
 * answer before it changed anything, so the second send is the first that acts.
 */
async function sendRouted(path: string, init?: RequestInit): Promise<Response> {
  const res = await send(await resolveTarget(), path, init)
  if (res.status !== 404) return res
  const routed = await routeToOwningHub(path, bodyOf(init))
  return routed ? send(routed, path, init) : res
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    await failFromResponse(res)
  }
  return res.json() as Promise<T>
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return readJson(await sendRouted(path, init))
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path)
}

/** Desktop-owned data always defaults to this machine's app. */
export async function apiGetFromDesktop<T>(path: string): Promise<T> {
  return readJson(await send(await resolveLocalTarget(), path))
}

export function apiPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

export function apiPatch<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return request<T>(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

export function apiPut<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return request<T>(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

export function apiDelete<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  if (body === undefined) return request<T>(path, { method: 'DELETE' })
  return request<T>(path, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

/** Raw fetch for SSE/streaming — returns the Response directly. */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const replayable = init?.body === undefined || typeof init.body === 'string'
  return replayable ? sendRouted(path, init) : send(await resolveTarget(), path, init)
}

/**
 * GET whose response BODY is raw bytes, not JSON — artifact content.
 *
 * Kept apart from {@link apiGet} because the two failure shapes differ: a
 * non-2xx here still carries a JSON `{ error }`, but a SUCCESS must not be
 * parsed or stringified at all. `read` writes these bytes straight to stdout and
 * `download` to a file, and an artifact can be a PNG or a PDF — routing them
 * through a JS string would utf-8-decode every invalid sequence into U+FFFD.
 * The returned stream is consumed by the caller (pipeline → stdout / file), so
 * nothing buffers the whole artifact in memory.
 */
export async function apiGetStream(
  path: string,
  /**
   * Machine-readable `code` values in the route's error payload that the caller
   * handles itself instead of exiting. Returns `{ code }` (no body) for those, so
   * a caller can fork on the CONDITION rather than on the human message text.
   */
  passThroughCodes: string[] = []
): Promise<{ body: ReadableStream<Uint8Array> | null; code?: string }> {
  const res = await sendRouted(path)
  if (!res.ok) {
    if (passThroughCodes.length > 0) {
      const body = await res.text().catch(() => '')
      let code: string | undefined
      try {
        code = (JSON.parse(body) as { code?: string }).code
      } catch {
        /* not JSON — fall through to the normal failure path */
      }
      if (code && passThroughCodes.includes(code)) return { body: null, code }
      await failFromText(body, res.status)
    }
    await failFromResponse(res)
  }
  return { body: res.body }
}

/**
 * POST/PUT whose request BODY is raw bytes — artifact create / upload / write /
 * append. Parameters ride the query string precisely because the body is the
 * content (same binary-safety reason as {@link apiGetStream}, in the other
 * direction).
 *
 * `duplex: 'half'` is mandatory for a streaming request body in undici.
 */
async function requestStream<T>(
  method: 'POST' | 'PUT',
  path: string,
  body: ReadableStream<Uint8Array>
): Promise<T> {
  // The body can be sent only once, so route BEFORE sending, not on a 404.
  await routeBeforeStream(path)
  const target = await resolveTarget()
  let res: Response
  try {
    res = await fetch(`${target.baseUrl}${path}`, {
      ...withAuth(
        {
          method,
          headers: { 'Content-Type': 'application/octet-stream' },
          body
        },
        target.token
      ),
      // Not in the DOM RequestInit type; required by undici for a stream body.
      duplex: 'half'
    } as RequestInit)
  } catch {
    connectError(target)
  }
  if (!res.ok) {
    await failFromResponse(res)
  }
  return res.json() as Promise<T>
}

/** {@link routeToOwningHub} ahead of a one-shot body: only when the current hub lacks it. */
async function routeBeforeStream(path: string): Promise<void> {
  if (resolveTaskCommandTarget()?.source === 'flag') return
  const entity = entityRefOf(path)
  if (!entity) return
  const probeHeaders = callerHeaders()
  if (await holdsEntity(await resolveTarget(), entity, probeHeaders)) return
  await routeToOwningHub(path, undefined)
}

export function apiPostStream<T>(path: string, body: ReadableStream<Uint8Array>): Promise<T> {
  return requestStream<T>('POST', path, body)
}

/** PUT counterpart of {@link apiPostStream} — `artifacts write` replaces content. */
export function apiPutStream<T>(path: string, body: ReadableStream<Uint8Array>): Promise<T> {
  return requestStream<T>('PUT', path, body)
}

/** Print a failed response's `{ error }` (or body/status) and exit 1. */
async function failFromResponse(res: Response): Promise<never> {
  return failFromText(await res.text().catch(() => ''), res.status)
}

function failFromText(body: string, status: number): never {
  let msg = `HTTP ${status}`
  try {
    msg = (JSON.parse(body) as { error?: string }).error ?? msg
  } catch {
    if (body) msg = body
  }
  console.error(msg)
  process.exit(1)
}

/**
 * `slay` across every hub the desktop app is connected to.
 *
 * Only the app knows its hubs and holds a sign-in for each. Its LOCAL hub lists
 * them (`GET /api/federation/hubs`) and forwards task data to any of them
 * (`/api/federation/hubs/:hubId/<rest path>`) with the app's sign-in there — see
 * `packages/apps/api/src/http/rest-api/federation.ts`. So a hub here is reached at
 * `<local hub>/api/federation/hubs/<id>`, and every command's ordinary REST path is
 * appended to that base unchanged: no command needs to know which hub it is on.
 *
 * Three uses:
 *   - `--hub <id|label>` picks one of the app's hubs for this invocation (index.ts).
 *   - `projects list` lists every hub's projects (projects.ts).
 *   - a task or project the current hub does not have is looked up on the others,
 *     and the command runs on the one hub that has it (api.ts).
 *
 * Absent (no app running, a standalone hub, a hub with login) → the CLI works
 * exactly as before, on its one hub.
 *
 * @module cli/federation
 */
import type { FederationHub } from '@slayzone/platform/hub-registry'
import { LOOPBACK_HOSTS } from '@slayzone/platform/hub-addr'
import { readBootstrapOwner } from '@slayzone/platform/hub-owner-file'
import { matchProjectRef } from '@slayzone/projects-contracts'
import { resolveTaskCommandTarget, type HubTarget } from './hub-config'
import { probeLocalHub } from './local-hub'

export type { FederationHub }

/** The local hub that lists and forwards to the app's hubs. */
export interface FederationGateway {
  baseUrl: string
  token: string | null
  hubs: FederationHub[]
}

let gatewayPromise: Promise<FederationGateway | null> | null = null

/** The hub this invocation was pointed at by `--hub` or by routing; null = none. */
let chosenHub: FederationHub | null = null

export function setChosenHub(hub: FederationHub): void {
  chosenHub = hub
}

/** Test seam: forget what this invocation learned. */
export function resetFederationForTests(): void {
  gatewayPromise = null
  chosenHub = null
}

function isLoopbackUrl(raw: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(raw).hostname.replace(/^\[|\]$/g, ''))
  } catch {
    return false
  }
}

function originOf(raw: string | undefined | null): string | null {
  if (!raw) return null
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
}

/**
 * Where the app's local hub may answer, most specific first: the hub this
 * invocation already targets when it is on this machine (a task terminal's own
 * hub), then the app found the usual way (its channel's fixed port).
 */
async function gatewayCandidates(): Promise<HubTarget[]> {
  const out: HubTarget[] = []
  const current = resolveTaskCommandTarget()
  if (current?.source === 'relay') {
    if (current.hubUrl && isLoopbackUrl(current.hubUrl))
      out.push({ baseUrl: originOf(current.hubUrl)!, token: null })
  } else if (current && current.source !== 'flag' && isLoopbackUrl(current.baseUrl)) {
    out.push({ baseUrl: current.baseUrl, token: current.token })
  }
  const dev =
    process.env.SLAYZONE_DEV === '1' || process.env.SLAYZONE_RELEASE_CHANNEL?.trim() === 'dev'
  const probe = await probeLocalHub({ dev }).catch(() => null)
  if (probe?.kind === 'found') {
    const ownerToken = probe.authRequired ? (await readBootstrapOwner(probe.root))?.token : null
    out.push({ baseUrl: `http://127.0.0.1:${probe.port}`, token: ownerToken ?? null })
  }
  return out
}

async function listHubsAt(target: HubTarget): Promise<FederationHub[] | null> {
  try {
    const res = await fetch(`${target.baseUrl}/api/federation/hubs`, {
      headers: target.token ? { Authorization: `Bearer ${target.token}` } : {},
      signal: AbortSignal.timeout(2_000)
    })
    if (!res.ok) return null
    const body = (await res.json()) as { data?: FederationHub[] }
    return Array.isArray(body.data) && body.data.length > 0 ? body.data : null
  } catch {
    return null
  }
}

/** The app's hubs and the local hub that reaches them, or null when there is no app. */
export function loadGateway(): Promise<FederationGateway | null> {
  gatewayPromise ??= (async () => {
    const seen = new Set<string>()
    for (const candidate of await gatewayCandidates()) {
      if (seen.has(candidate.baseUrl)) continue
      seen.add(candidate.baseUrl)
      const hubs = await listHubsAt(candidate)
      if (hubs) return { ...candidate, hubs }
    }
    return null
  })()
  return gatewayPromise
}

export type HubMatch =
  | { kind: 'match'; hub: FederationHub }
  | { kind: 'ambiguous'; hubs: FederationHub[] }
  | { kind: 'none' }

/** `--hub <ref>`: an exact hub id, else a label (any case). */
export function matchFederationHub(hubs: readonly FederationHub[], ref: string): HubMatch {
  const byId = hubs.find((h) => h.id === ref)
  if (byId) return { kind: 'match', hub: byId }
  const lower = ref.trim().toLowerCase()
  const byLabel = hubs.filter((h) => h.label.toLowerCase() === lower)
  if (byLabel.length === 1) return { kind: 'match', hub: byLabel[0] }
  if (byLabel.length > 1) return { kind: 'ambiguous', hubs: byLabel }
  return { kind: 'none' }
}

/** How to call `hub`: the local hub directly, any other through it. */
export function targetForHub(gateway: FederationGateway, hub: FederationHub): HubTarget {
  if (hub.kind === 'local') return { baseUrl: gateway.baseUrl, token: gateway.token }
  return {
    baseUrl: `${gateway.baseUrl}/api/federation/hubs/${encodeURIComponent(hub.id)}`,
    token: gateway.token
  }
}

/**
 * Which of the app's hubs this invocation is working on — the one `--hub` or
 * routing chose, else the one its target names. Null when the target is a hub the
 * app is not connected to (`slay hub use` elsewhere): then nothing here applies.
 */
export function currentHub(gateway: FederationGateway): FederationHub | null {
  if (chosenHub) return chosenHub
  const local = gateway.hubs.find((h) => h.kind === 'local') ?? null
  const target = resolveTaskCommandTarget()
  if (!target) return local
  const origin = originOf(target.source === 'relay' ? target.hubUrl : target.baseUrl)
  if (!origin) return null
  if (origin === originOf(gateway.baseUrl)) return local
  return gateway.hubs.find((h) => h.origin !== null && originOf(h.origin) === origin) ?? null
}

/** What a request that came back 404 was looking for, judged from its own path/body. */
export type EntityRef = { kind: 'task'; ref: string } | { kind: 'project'; ref: string }

export function entityRefOf(path: string, body?: unknown): EntityRef | null {
  const [pathname, query = ''] = path.split('?')
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (segments[0] === 'api' && segments[1] === 'tasks' && segments[2] && segments[2] !== 'search')
    return { kind: 'task', ref: segments[2] }
  if (segments[0] === 'api' && segments[1] === 'projects' && segments[2])
    return { kind: 'project', ref: segments[2] }
  const params = new URLSearchParams(query)
  const taskInQuery = params.get('taskId')
  if (taskInQuery) return { kind: 'task', ref: taskInQuery }
  const projectInQuery = params.get('project')
  if (projectInQuery) return { kind: 'project', ref: projectInQuery }
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    // A transfer's `project` is the DESTINATION, on the hub it names: not ours to route.
    if (typeof b.hub === 'string' && b.hub) return null
    if (typeof b.taskId === 'string' && b.taskId) return { kind: 'task', ref: b.taskId }
    if (typeof b.project === 'string' && b.project) return { kind: 'project', ref: b.project }
  }
  return null
}

/** One GET to a hub; null when unreachable. Never exits. */
export async function getAt<T>(
  target: HubTarget,
  path: string,
  headers: Headers
): Promise<{ status: number; body: T | null } | null> {
  const h = new Headers(headers)
  if (target.token) h.set('Authorization', `Bearer ${target.token}`)
  try {
    const res = await fetch(`${target.baseUrl}${path}`, {
      headers: h,
      signal: AbortSignal.timeout(10_000)
    })
    const body = (await res.json().catch(() => null)) as T | null
    return { status: res.status, body }
  } catch {
    return null
  }
}

/** Does `hub` hold `entity`? A prefix that is ambiguous there still counts. */
export async function holdsEntity(
  target: HubTarget,
  entity: EntityRef,
  headers: Headers
): Promise<boolean> {
  if (entity.kind === 'task') {
    const res = await getAt(target, `/api/tasks/${encodeURIComponent(entity.ref)}`, headers)
    return res !== null && (res.status === 200 || res.status === 400)
  }
  const res = await getAt<{ data?: Array<{ id: string; name: string }> }>(
    target,
    '/api/projects',
    headers
  )
  if (!res || res.status !== 200 || !Array.isArray(res.body?.data)) return false
  return matchProjectRef(res.body.data, entity.ref).kind !== 'none'
}

export type OwnerLookup =
  | { kind: 'owner'; hub: FederationHub; target: HubTarget }
  | { kind: 'ambiguous'; hubs: FederationHub[] }
  | { kind: 'none' }

/**
 * Which of the app's OTHER hubs holds `entity`. `none` also when the current hub
 * holds it after all (the 404 was about something else) or when there is no app.
 */
export async function findOwningHub(
  entity: EntityRef,
  currentTarget: HubTarget,
  headers: Headers
): Promise<OwnerLookup> {
  const gateway = await loadGateway()
  if (!gateway) return { kind: 'none' }
  const current = currentHub(gateway)
  if (!current) return { kind: 'none' }
  const others = gateway.hubs.filter((h) => h.id !== current.id && h.signedIn)
  if (others.length === 0) return { kind: 'none' }
  const [here, ...there] = await Promise.all([
    holdsEntity(currentTarget, entity, headers),
    ...others.map((h) => holdsEntity(targetForHub(gateway, h), entity, headers))
  ])
  if (here) return { kind: 'none' }
  const owners = others.filter((_, i) => there[i])
  if (owners.length === 1)
    return { kind: 'owner', hub: owners[0], target: targetForHub(gateway, owners[0]) }
  if (owners.length > 1) return { kind: 'ambiguous', hubs: owners }
  return { kind: 'none' }
}

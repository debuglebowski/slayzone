import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FederationHub } from '@slayzone/platform/hub-registry'
import { TEST_ISOLATION_ENV } from '../../../shared/test-utils/caller-env.js'
import { entityRefOf, matchFederationHub } from './federation'

// Never reach the developer's real app: the gateway is found through
// SLAYZONE_HUB_ADDRESS below, nothing else.
vi.mock('./local-hub', () => ({ probeLocalHub: async () => ({ kind: 'absent' }) }))

const hub = (id: string, label: string, kind: 'local' | 'remote' = 'remote'): FederationHub => ({
  id,
  kind,
  label,
  origin: kind === 'local' ? null : `https://${id}.example`,
  signedIn: true
})

describe('entityRefOf', () => {
  it.each([
    ['/api/tasks/abc', undefined, { kind: 'task', ref: 'abc' }],
    ['/api/tasks/abc/subtasks', undefined, { kind: 'task', ref: 'abc' }],
    ['/api/tasks/search?q=x', undefined, null],
    ['/api/tasks?project=My%20Proj', undefined, { kind: 'project', ref: 'My Proj' }],
    ['/api/projects/slay', undefined, { kind: 'project', ref: 'slay' }],
    ['/api/artifacts?taskId=t1&title=x', undefined, { kind: 'task', ref: 't1' }],
    ['/api/tasks', { project: 'Remote' }, { kind: 'project', ref: 'Remote' }],
    ['/api/tags', { taskId: 't2' }, { kind: 'task', ref: 't2' }],
    ['/api/tasks', { project: 'Dest', hub: 'other' }, null],
    ['/api/views', undefined, null]
  ])('%s %j', (path, body, expected) => {
    expect(entityRefOf(path, body)).toEqual(expected)
  })
})

describe('matchFederationHub', () => {
  const hubs = [hub('local', 'This Mac', 'local'), hub('hub:a', 'Office'), hub('hub:b', 'office')]
  it('matches an id exactly, then a label in any case', () => {
    expect(matchFederationHub(hubs, 'hub:a')).toEqual({ kind: 'match', hub: hubs[1] })
    expect(matchFederationHub(hubs, 'this mac')).toEqual({ kind: 'match', hub: hubs[0] })
    expect(matchFederationHub(hubs, 'OFFICE')).toEqual({ kind: 'ambiguous', hubs: hubs.slice(1) })
    expect(matchFederationHub(hubs, 'nope')).toEqual({ kind: 'none' })
  })
})

/** A fake hub: `routes` maps `METHOD path` (no query) to a JSON reply. */
type Routes = Record<string, { status: number; body: unknown }>

function fakeHub(routes: Routes, log: string[], name: string) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '').split('?')[0]
    log.push(`${name} ${req.method} ${req.url}`)
    const route = routes[`${req.method} ${path}`] ?? { status: 404, body: { error: 'Not found' } }
    res.writeHead(route.status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(route.body))
  }
}

describe('routing to the hub that holds it', () => {
  let servers: Server[] = []
  let log: string[] = []
  let local: Routes
  let remotes: Record<string, Routes>
  const env = { ...process.env }

  async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void) {
    const server = createServer(handler)
    servers.push(server)
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    return (server.address() as AddressInfo).port
  }

  beforeEach(async () => {
    vi.resetModules()
    log = []
    remotes = { 'hub:a': {}, 'hub:b': {} }
    local = {
      'GET /api/federation/hubs': {
        status: 200,
        body: {
          data: [hub('local', 'This Mac', 'local'), hub('hub:a', 'Office'), hub('hub:b', 'Cloud')]
        }
      }
    }
    // The local hub: its own routes, and /api/federation/hubs/<id>/… to a remote.
    const port = await listen((req, res) => {
      const m = /^\/api\/federation\/hubs\/([^/]+)(\/.*)$/.exec(req.url ?? '')
      if (m) {
        req.url = m[2]
        return fakeHub(
          remotes[decodeURIComponent(m[1])] ?? {},
          log,
          decodeURIComponent(m[1])
        )(req, res)
      }
      return fakeHub(local, log, 'local')(req, res)
    })
    // Keep the run's moved hub port block: without it, a lookup that falls back to
    // the port block would land on the shipped one, where the developer's app runs.
    for (const key of Object.keys(process.env))
      if (key.startsWith('SLAYZONE_') && !TEST_ISOLATION_ENV.has(key)) delete process.env[key]
    process.env.SLAYZONE_HUB_ADDRESS = `127.0.0.1:${port}`
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`)
    }) as never)
  })

  afterEach(async () => {
    process.env = { ...env }
    vi.restoreAllMocks()
    await Promise.all(servers.map((s) => new Promise((r) => s.close(r))))
    servers = []
  })

  it('runs the command on the one other hub that has the task, and stays there', async () => {
    remotes['hub:a']['GET /api/tasks/abc'] = { status: 200, body: { data: { id: 'abc' } } }
    remotes['hub:a']['GET /api/tasks/abc/subtasks'] = { status: 200, body: { data: ['s'] } }
    const { apiGet } = await import('./api')
    expect(await apiGet('/api/tasks/abc')).toEqual({ data: { id: 'abc' } })
    expect(await apiGet('/api/tasks/abc/subtasks')).toEqual({ data: ['s'] })
    expect(log.filter((l) => l.includes('subtasks'))).toEqual(['hub:a GET /api/tasks/abc/subtasks'])
  })

  it('finds a project by name on another hub for a create', async () => {
    remotes['hub:b']['GET /api/projects'] = {
      status: 200,
      body: { data: [{ id: 'p1', name: 'SlayZone remote' }] }
    }
    remotes['hub:b']['POST /api/tasks'] = { status: 200, body: { data: { id: 'new' } } }
    const { apiPost } = await import('./api')
    expect(await apiPost('/api/tasks', { project: 'slayzone remote', title: 'x' })).toEqual({
      data: { id: 'new' }
    })
    expect(log).toContain('hub:b POST /api/tasks')
  })

  it('refuses, naming the hubs, when several have it', async () => {
    remotes['hub:a']['GET /api/tasks/abc'] = { status: 200, body: {} }
    remotes['hub:b']['GET /api/tasks/abc'] = { status: 200, body: {} }
    const { apiGet } = await import('./api')
    await expect(apiGet('/api/tasks/abc')).rejects.toThrow('exit 1')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Office, Cloud'))
  })

  it('keeps a 404 that was about something else when this hub has the task', async () => {
    local['GET /api/tasks/abc'] = { status: 200, body: {} }
    remotes['hub:a']['GET /api/tasks/abc'] = { status: 200, body: {} }
    const { apiGet } = await import('./api')
    await expect(apiGet('/api/tasks/abc/artifacts')).rejects.toThrow('exit 1')
    expect(log.some((l) => l.startsWith('hub:a GET /api/tasks/abc/artifacts'))).toBe(false)
  })

  it('never routes when --hub named the hub', async () => {
    remotes['hub:a']['GET /api/tasks/abc'] = { status: 200, body: {} }
    const { setHubOverride } = await import('./hub-config')
    setHubOverride({ baseUrl: `http://${process.env.SLAYZONE_HUB_ADDRESS}`, token: null })
    const { apiGet } = await import('./api')
    await expect(apiGet('/api/tasks/abc')).rejects.toThrow('exit 1')
    expect(log.some((l) => l.startsWith('hub:a'))).toBe(false)
  })
})

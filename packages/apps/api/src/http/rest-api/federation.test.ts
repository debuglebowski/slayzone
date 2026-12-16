import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FederationHubCredential } from '@slayzone/platform/hub-registry'
import { setAppDeps, type AppDeps } from '../../app-deps'
import { federationForwardAllowed, forwardedPathOf, registerFederationRoutes } from './federation'

describe('federationForwardAllowed', () => {
  it.each([
    ['GET', '/api/projects'],
    ['GET', '/api/projects/abc'],
    ['GET', '/api/computers'],
    ['GET', '/api/tasks'],
    ['POST', '/api/tasks'],
    ['GET', '/api/tasks/search'],
    ['PATCH', '/api/tasks/abc'],
    ['DELETE', '/api/tasks/abc'],
    ['POST', '/api/tasks/abc/done'],
    ['POST', '/api/tasks/abc/subtasks'],
    ['POST', '/api/tasks/abc/findings/f1/move'],
    ['GET', '/api/tasks/abc/artifacts'],
    ['GET', '/api/task-moves/m1'],
    ['PUT', '/api/artifacts/a1/content'],
    ['POST', '/api/tags'],
    ['GET', '/api/views/Daily/artifacts']
  ])('allows %s %s', (method, path) => {
    expect(federationForwardAllowed(method, path)).toBe(true)
  })

  it.each([
    ['POST', '/api/projects'],
    ['PATCH', '/api/projects/abc'],
    ['POST', '/api/pty/start'],
    ['POST', '/api/chat/t1/send'],
    ['POST', '/api/agent/t1/send'],
    ['GET', '/api/processes'],
    ['POST', '/api/browser/eval'],
    ['POST', '/api/tasks/abc/worktree'],
    ['POST', '/api/tasks/abc/reset-conversation'],
    ['PUT', '/api/tasks/abc/layout'],
    ['POST', '/api/tasks/abc/panels'],
    ['PUT', '/api/tasks/abc/controller'],
    ['POST', '/api/automations/a1/run'],
    ['GET', '/api/hub/users'],
    ['POST', '/api/open-task'],
    ['GET', '/api/tasksx']
  ])('refuses %s %s', (method, path) => {
    expect(federationForwardAllowed(method, path)).toBe(false)
  })
})

describe('forwardedPathOf', () => {
  it('keeps the path and query after the hub id, as sent', () => {
    expect(
      forwardedPathOf('/api/federation/hubs/hub%3Ahttps%3A%2F%2Fx/api/tasks?project=a%20b')
    ).toBe('/api/tasks?project=a%20b')
    expect(forwardedPathOf('/api/federation/hubs/x')).toBeNull()
    expect(forwardedPathOf('/api/tasks')).toBeNull()
  })
})

describe('federation routes', () => {
  let remote: Server
  let gateway: Server
  let gatewayUrl = ''
  let requests = 0
  let seen: { method?: string; url?: string; auth?: string; caller?: string; body?: string }
  let hubs: FederationHubCredential[] = []

  beforeAll(async () => {
    remote = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        seen = {
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          caller: req.headers['x-slayzone-caller'] as string | undefined,
          body
        }
        requests++
        if (req.url === '/api/tasks/drop' || (req.url === '/api/tasks/reset' && requests === 1)) {
          req.socket.destroy()
          return
        }
        if (req.url === '/api/tasks/stall' && requests === 1) return
        if (req.url?.includes('expired')) {
          res.writeHead(401).end()
          return
        }
        res.writeHead(201, { 'content-type': 'application/json', 'x-internal': 'no' })
        res.end(JSON.stringify({ ok: true, data: { from: 'remote' } }))
      })
    })
    await new Promise<void>((r) => remote.listen(0, '127.0.0.1', r))
    const origin = `http://127.0.0.1:${(remote.address() as AddressInfo).port}`

    const app = express()
    app.use(express.json())
    registerFederationRoutes(app)
    gateway = createServer(app)
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r))
    gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`

    setAppDeps({ federationHubs: async () => hubs } as unknown as AppDeps)
    hubs = [
      { id: 'local', kind: 'local', label: 'This Mac', origin: null, token: null },
      { id: 'hub:remote', kind: 'remote', label: 'Remote', origin, token: 'secret-bearer' },
      { id: 'hub:nologin', kind: 'remote', label: 'Never', origin, token: null }
    ]
  })

  afterAll(async () => {
    await new Promise((r) => gateway.close(r))
    await new Promise((r) => remote.close(r))
  })

  beforeEach(() => {
    seen = {}
    requests = 0
  })

  const hubPath = (id: string, path: string) =>
    `${gatewayUrl}/api/federation/hubs/${encodeURIComponent(id)}${path}`

  it('lists hubs without their credentials', async () => {
    const res = await fetch(`${gatewayUrl}/api/federation/hubs`)
    const body = (await res.json()) as { data: Array<Record<string, unknown>> }
    expect(body.data.map((h) => [h.id, h.signedIn])).toEqual([
      ['local', true],
      ['hub:remote', true],
      ['hub:nologin', false]
    ])
    expect(JSON.stringify(body)).not.toContain('secret-bearer')
  })

  it('forwards task data with the app’s sign-in and returns the reply', async () => {
    const res = await fetch(hubPath('hub:remote', '/api/tasks?project=x%20y'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer local-hop',
        'x-slayzone-caller': 'agent'
      },
      body: JSON.stringify({ title: 'hello' })
    })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ ok: true, data: { from: 'remote' } })
    expect(res.headers.get('x-internal')).toBeNull()
    expect(seen).toEqual({
      method: 'POST',
      url: '/api/tasks?project=x%20y',
      auth: 'Bearer secret-bearer',
      caller: 'agent',
      body: JSON.stringify({ title: 'hello' })
    })
  })

  it.each(['reset', 'stall'])('recovers a task read after a connection %s', async (failure) => {
    const res = await fetch(hubPath('hub:remote', '/api/tasks/' + failure), {
      signal: AbortSignal.timeout(3_000)
    })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ ok: true, data: { from: 'remote' } })
    expect(requests).toBe(2)
    expect(seen.auth).toBe('Bearer secret-bearer')
  })

  it('stops after one failed read retry', async () => {
    const res = await fetch(hubPath('hub:remote', '/api/tasks/drop'))
    expect(res.status).toBe(502)
    expect(requests).toBe(2)
  })

  it('does not retry a write when the response is lost', async () => {
    const res = await fetch(hubPath('hub:remote', '/api/tasks/drop'), { method: 'DELETE' })
    expect(res.status).toBe(502)
    expect(requests).toBe(1)
  })

  it('passes through a refused task read without retrying', async () => {
    const res = await fetch(hubPath('hub:remote', '/api/tasks/expired'))
    expect(res.status).toBe(401)
    expect(requests).toBe(1)
  })

  it('refuses what runs code on the other hub, without calling it', async () => {
    const res = await fetch(hubPath('hub:remote', '/api/pty/start'), { method: 'POST' })
    expect(res.status).toBe(403)
    expect(seen).toEqual({})
  })

  it('says to sign in when the app holds no sign-in, or it expired', async () => {
    const none = await fetch(hubPath('hub:nologin', '/api/tasks'))
    expect(none.status).toBe(401)
    expect(((await none.json()) as { error: string }).error).toContain('Sign in')
    const expired = await fetch(hubPath('hub:remote', '/api/views/expired'))
    expect(expired.status).toBe(401)
    expect(((await expired.json()) as { error: string }).error).toContain('expired')
  })

  it('refuses an unknown hub and the local hub', async () => {
    expect((await fetch(hubPath('hub:nope', '/api/tasks'))).status).toBe(404)
    expect((await fetch(hubPath('local', '/api/tasks'))).status).toBe(400)
  })
})

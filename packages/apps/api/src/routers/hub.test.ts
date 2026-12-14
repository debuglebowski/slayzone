/**
 * hub router contract tests (multi-hub federation, Phase 1) — exercise
 * `describe` + `setLabel` via tRPC createCaller against the in-memory harness DB.
 *
 * Covers the graceful-degrade contract: `describe` must work with NO
 * HubDescribeDeps wired (plain local sidecar — multi_hub off), reporting
 * authRequired:false + the default switches (and no certificate fingerprint: the
 * hub holds no certificate), and must reflect the wired deps + the stored
 * `hub_label` k/v when present.
 *
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { HUB_API_VERSION, HUB_FEATURES, MIN_CLIENT_API } from '@slayzone/trpc-server/api-version'
import { test, expect } from 'vitest'
import { CHAT_HISTORY_DISPLAY_VERSION } from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { setAuthGate } from '@slayzone/trpc-server'
import { setAppDeps, setHubDescribeDeps, type AppDeps } from '../app-deps.js'
import { hubRouter } from './hub.js'
import { appRouter } from '../router.js'

const h = await createTestHarness()
const ctx = { db: h.slayDb }
const caller = hubRouter.createCaller(ctx as never)

// Only appGetVersion is read by hub.describe.
setAppDeps({ appGetVersion: () => '9.9.9-test' } as unknown as AppDeps)

test('hub.describe degrades gracefully with no deps wired (local sidecar)', async () => {
  const d = await caller.describe()
  expect(d.version).toBe('9.9.9-test')
  expect('fingerprint' in d).toBe(false)
  expect(d.authRequired).toBe(false)
  // Unwired → the desktop app's defaults, so `describe` never lies about a hub that
  // never told it anything.
  expect(d.switches).toEqual({
    requireLogin: false,
    enablePassword: true,
    enableSso: false,
    enableProcesses: true,
    enableIntegrations: true,
    enableTelemetry: true,
    enablePush: true,
    requirePushRedacted: false,
    enableMcpOAuth: false
  })
  expect(d.label).toBeNull()
  // This hub reads compact (base64) bytes in inputs, so a client may send them so;
  // it also serves tool previews and the current chat history display version.
  expect(d.wire).toEqual({
    compactBytes: true,
    toolPreviews: true,
    chatDisplay: CHAT_HISTORY_DISPLAY_VERSION
  })
  // The client ↔ hub API contract (`@slayzone/trpc-server/api-version`): what a client
  // compares itself with before it sends this hub anything else.
  expect(d.api).toEqual({ version: HUB_API_VERSION, minClient: MIN_CLIENT_API })
  expect(d.features).toEqual([...HUB_FEATURES])
})

test('hub.describe reports the data generation: null unwired, else the wired value', async () => {
  expect((await caller.describe()).dataGeneration).toBeNull()
  setHubDescribeDeps({
    getAuthRequired: () => false,
    getSwitches: () => defaultSwitches(),
    getDataGeneration: () => 'gen-after-restore'
  })
  expect((await caller.describe()).dataGeneration).toBe('gen-after-restore')
  setHubDescribeDeps(null)
})

function defaultSwitches() {
  return {
    requireLogin: false,
    enablePassword: true,
    enableSso: false,
    enableProcesses: true,
    enableIntegrations: true,
    enableTelemetry: true,
    enablePush: true,
    requirePushRedacted: false,
    enableMcpOAuth: false
  }
}

test('hub.setLabel persists a label that describe then reports', async () => {
  await caller.setLabel({ label: '  Prod EU  ' })
  const d = await caller.describe()
  expect(d.label).toBe('Prod EU') // trimmed on write
})

test('hub.describe reflects the wired deps (authRequired + every switch); never a fingerprint', async () => {
  const switches = {
    requireLogin: true,
    enablePassword: false,
    enableSso: true,
    enableProcesses: false,
    enableIntegrations: false,
    enableTelemetry: false,
    enablePush: false,
    requirePushRedacted: false,
    enableMcpOAuth: false
  }
  setHubDescribeDeps({ getAuthRequired: () => true, getSwitches: () => switches })
  const d = await caller.describe()
  expect(d.authRequired).toBe(true)
  expect(d.switches).toEqual(switches)
  // The hub never terminates TLS, so it has no certificate to report — the field is
  // gone from the shape (no client ever read it).
  expect('fingerprint' in d).toBe(false)
  // Reset so the unwired-default is not leaked into other suites in-process.
  setHubDescribeDeps({
    getAuthRequired: () => false,
    getSwitches: () => ({
      requireLogin: false,
      enablePassword: true,
      enableSso: false,
      enableProcesses: true,
      enableIntegrations: true,
      enableTelemetry: true,
      enablePush: true,
      requirePushRedacted: false,
      enableMcpOAuth: false
    })
  })
})

// ── Auth gate (Phase 6 enforcement) ──────────────────────────────────────────

test('auth gate OFF: gated procedures run without a principal (byte-identical)', async () => {
  setAuthGate(() => false)
  // setLabel is a gated (publicProcedure) call — must succeed when the gate is off.
  await caller.setLabel({ label: 'no-auth-ok' })
  expect((await caller.describe()).label).toBe('no-auth-ok')
})

test('auth gate ON + no principal: gated proc 401s, but open describe still works', async () => {
  setAuthGate(() => true)
  // describe is openProcedure → reachable for discovery even without a principal.
  const d = await caller.describe()
  expect(d.label).toBe('no-auth-ok')
  // setLabel is gated → UNAUTHORIZED (ctx has no principal).
  let caught: unknown = null
  try {
    await caller.setLabel({ label: 'should-not-persist' })
  } catch (e) {
    caught = e
  }
  expect(caught).not.toBeNull()
  // TRPCError carries `.code` (string) + the message we set.
  const err = caught as { code?: string; message?: string }
  expect(
    err.code === 'UNAUTHORIZED' || (err.message ?? '').includes('requires authentication')
  ).toBe(true)
  // The rejected write did not persist.
  expect((await caller.describe()).label).toBe('no-auth-ok')
})

test('auth gate ON + principal present: gated proc runs', async () => {
  setAuthGate(() => true)
  // `scopes: ['full']` — every REAL principal resolved via verifySession
  // carries this (see hub-trpc-context.ts); a principal with no scopes at all
  // is what a scoped web session with an empty grant would look like, which
  // correctly gets FORBIDDEN on hub.setLabel (never-classified) rather than
  // running. This fixture models an ordinary authenticated (desktop/CLI) call.
  // An ADMIN account: the hub's name is the admin's to set (T-15). Through `appRouter`,
  // so the gates see the real paths (`hub.setLabel`, `hub.describe`) and their real
  // role and owner classification (T-17) — a bare `setLabel` is classified nowhere.
  const authedCaller = appRouter.createCaller({
    db: h.slayDb,
    principal: { userId: 'u1', role: 'admin', orgId: null, scopes: ['full'] }
  } as never).hub
  await authedCaller.setLabel({ label: 'authed-write' })
  expect((await authedCaller.describe()).label).toBe('authed-write')
  // Reset the gate so other in-process suites are unaffected.
  setAuthGate(() => false)
})

test("hub.describe reports the caller's own scopes; null without a principal (#164)", async () => {
  // No principal (a hub without login): nothing restricts the caller.
  expect((await caller.describe()).scopes).toBeNull()
  // A web session: what the scope gate will check, so a client can skip calls it
  // would only be refused (the warm-pool push).
  const web = appRouter.createCaller({
    db: h.slayDb,
    principal: { userId: 'u3', role: 'user', orgId: null, scopes: ['read', 'tasks', 'agent'] }
  } as never).hub
  // Gate off: the scope gate is inert, so there is nothing to report even for a
  // scoped principal (a stale web-session cookie on a hub without login).
  expect((await web.describe()).scopes).toBeNull()
  setAuthGate(() => true)
  try {
    expect((await web.describe()).scopes).toEqual(['read', 'tasks', 'agent'])
  } finally {
    setAuthGate(() => false)
  }
})

test('hub.describe says what the hub made of the socket credential (connection-auth.ts)', async () => {
  const describeWith = (ctx: Record<string, unknown>) =>
    appRouter.createCaller({ db: h.slayDb, ...ctx } as never).hub.describe()
  // Login off: nothing to say.
  expect((await describeWith({ principal: null })).auth).toBeNull()
  setAuthGate(() => true)
  try {
    expect((await describeWith({ principal: null })).auth).toBe('none')
    expect((await describeWith({ principal: null, connectionAuth: 'refused' })).auth).toBe(
      'refused'
    )
    expect((await describeWith({ principal: null, connectionAuth: 'unavailable' })).auth).toBe(
      'pending'
    )
    expect(
      (
        await describeWith({
          principal: { userId: 'u4', role: 'user', orgId: null, scopes: ['full'] }
        })
      ).auth
    ).toBe('signed-in')
  } finally {
    setAuthGate(() => false)
  }
})

test('auth gate ON + a non-admin account: setLabel is FORBIDDEN, describe still works (T-15)', async () => {
  setAuthGate(() => true)
  try {
    const userCaller = appRouter.createCaller({
      db: h.slayDb,
      principal: { userId: 'u2', role: 'user', orgId: null, scopes: ['full'] }
    } as never).hub
    let code = ''
    try {
      await userCaller.setLabel({ label: 'not-allowed' })
    } catch (err) {
      code = (err as { code?: string }).code ?? ''
    }
    expect(code).toBe('FORBIDDEN')
    expect((await userCaller.describe()).label).toBe('authed-write')
  } finally {
    setAuthGate(() => false)
  }
})

test('hub.describe is the API contract anchor: no field it ever had may go', async () => {
  // Every client of every release reads these to find out whether it can talk to this
  // hub at all (`@slayzone/trpc-server/api-version`). Adding is fine; removing or
  // retyping one strands the clients that read it.
  const d = await caller.describe()
  expect(typeof d.version).toBe('string')
  expect(typeof d.authRequired).toBe('boolean')
  expect(typeof d.switches).toBe('object')
  expect('scopes' in d).toBe(true)
  expect('label' in d).toBe(true)
  expect(Number.isInteger(d.api.version)).toBe(true)
  expect(Number.isInteger(d.api.minClient)).toBe(true)
  expect(Array.isArray(d.features)).toBe(true)
  expect(typeof d.wire).toBe('object')
})

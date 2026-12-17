/**
 * The per-operation liveness check (verify.ts `idpSessionLiveNow`) runs on the hub's
 * main thread for every operation and every subscription output of an open socket
 * (T5): it reads through statements prepared once per database, not compiled again on
 * each call — and still sees every change (a disabled account, a deleted session, a
 * changed role) at once.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHubAuth, type HubAuth } from './auth'
import { createHubUser } from './users'
import { idpSessionLiveNow, verifySession } from './verify'
import type { SessionBinding } from './idp-roles'

let tmpDir: string
let dbPath: string
let auth: HubAuth

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'hub-live-now-'))
  dbPath = join(tmpDir, 'slayzone.auth.sqlite')
  auth = await createHubAuth({
    dbPath,
    baseURL: 'http://127.0.0.1:9999',
    secret: 'hub-auth-test-secret-at-least-32-chars-long'
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(tmpDir, { recursive: true, force: true })
})

async function signedIn(): Promise<{ userId: string; binding: SessionBinding }> {
  const created = await createHubUser(auth, { email: 'live@example.com', role: 'user' })
  if ('error' in created) throw new Error(created.error)
  const { token } = await auth.api.signInEmail({
    body: { email: 'live@example.com', password: created.password }
  })
  const ctx = await verifySession(auth, { authorization: `Bearer ${token}` })
  if (!ctx) throw new Error('no session')
  return {
    userId: ctx.userId,
    binding: {
      createdAtMs: new Date(ctx.session.createdAt).getTime(),
      sessionId: ctx.session.id,
      role: 'user'
    }
  }
}

describe('idpSessionLiveNow (mode off)', () => {
  it('prepares no statement after the first call', async () => {
    const { userId, binding } = await signedIn()
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(true)
    const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare')
    for (let i = 0; i < 50; i++) expect(idpSessionLiveNow(auth, userId, binding)).toBe(true)
    expect(prepare).not.toHaveBeenCalled()
  })

  it('still sees a disabled account, a changed role and a deleted session at once', async () => {
    const { userId, binding } = await signedIn()
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(true)

    // Written straight to the file, as another runtime of the hub would.
    const raw = new DatabaseSync(dbPath)
    const set = (q: string, ...p: Array<string | number | null>): void => {
      raw.prepare(q).run(...p)
    }
    set('UPDATE "user" SET disabledAt = ? WHERE id = ?', Date.now(), userId)
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(false)
    set('UPDATE "user" SET disabledAt = NULL WHERE id = ?', userId)
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(true)

    set(`UPDATE "user" SET role = 'admin' WHERE id = ?`, userId)
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(false)
    set(`UPDATE "user" SET role = 'user' WHERE id = ?`, userId)
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(true)

    set('DELETE FROM session WHERE id = ?', binding.sessionId as string)
    raw.close()
    expect(idpSessionLiveNow(auth, userId, binding)).toBe(false)
  })
})

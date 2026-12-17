/**
 * Every write that can change who owns a computer row moves the ownership
 * generation, so a cached "this user owns this computer" is dropped at once.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computerOwnershipGeneration } from './ownership-generation'
import {
  deleteComputer,
  registerComputer,
  replaceComputer,
  retireStaleLocalComputers,
  setComputerOwner
} from './store'
import { claimComputer } from './visibility'
import { createMigratedDb, type TestDb } from './test-db'

let t: TestDb
beforeEach(() => {
  t = createMigratedDb()
})
afterEach(() => t.close())

const add = async (name: string): Promise<string> =>
  (await registerComputer(t.db, { name, platform: 'darwin-arm64', version: '0.36.0' })).id

async function moves(fn: () => Promise<unknown>): Promise<boolean> {
  const before = computerOwnershipGeneration()
  await fn()
  return computerOwnershipGeneration() !== before
}

describe('computer ownership generation', () => {
  it('moves on owner set, claim, delete, replace and local retirement', async () => {
    const a = await add('a')
    expect(await moves(() => setComputerOwner(t.db, a, 'u1'))).toBe(true)
    const b = await add('b')
    expect(await moves(() => claimComputer(t.db, b, 'u1'))).toBe(true)
    expect(await moves(() => deleteComputer(t.db, b))).toBe(true)
    const c = await add('c')
    const d = await add('d')
    expect(await moves(() => replaceComputer(t.db, { computerId: c, successorId: d }))).toBe(true)
    const e1 = await add('same')
    const e2 = await add('same')
    expect(
      await moves(() => retireStaleLocalComputers(t.db, { name: 'same', keepComputerId: e2 }))
    ).toBe(true)
    expect(e1).not.toBe(e2)
  })

  it('stays put when nothing changed hands', async () => {
    const a = await add('a')
    await setComputerOwner(t.db, a, 'u1')
    // Claiming an owned computer changes nothing.
    expect(await moves(() => claimComputer(t.db, a, 'u2'))).toBe(false)
    expect(
      await moves(() => retireStaleLocalComputers(t.db, { name: 'a', keepComputerId: a }))
    ).toBe(false)
  })
})

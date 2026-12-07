import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createPrWatchStore } from './pr-watch-store'
import type { PrWatchSnapshot } from './pr-watch'

const h = await createTestHarness()
const raw = h.db
const store = createPrWatchStore(h.slayDb)
afterAll(() => h.cleanup())

const NOW = Date.parse('2026-12-07T12:00:00Z')
const SNAP: PrWatchSnapshot = {
  prUrl: 'https://github.com/acme/app/pull/7',
  state: 'OPEN',
  conflicting: false,
  failing: ['build#1'],
  passedOid: null,
  seen: ['r1']
}

beforeEach(() => {
  raw.exec('DELETE FROM task_pr_watch; DELETE FROM tasks; DELETE FROM projects;')
  raw.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run('p1', 'P', '#000')
  for (const id of ['t1', 't2'])
    raw
      .prepare('INSERT INTO tasks (id, project_id, title, status) VALUES (?, ?, ?, ?)')
      .run(id, 'p1', id, 'in_progress')
})

describe('pr-watch store', () => {
  it('is off by default, and switches on and off per task', async () => {
    expect(await store.isWatching('t1')).toBe(false)
    await store.setWatching('t1', true, NOW)
    expect(await store.isWatching('t1')).toBe(true)
    expect(await store.isWatching('t2')).toBe(false)
    await store.setWatching('t1', false, NOW)
    expect(await store.isWatching('t1')).toBe(false)
  })

  it('lists watched tasks with what was already told (null before the first look)', async () => {
    await store.setWatching('t1', true, NOW)
    await store.setWatching('t2', true, NOW)
    await store.saveSnapshot('t1', SNAP)
    expect(await store.listWatched()).toEqual(
      new Map([
        ['t1', SNAP],
        ['t2', null]
      ])
    )
  })

  it('switching on again keeps the snapshot; off then on starts afresh', async () => {
    await store.setWatching('t1', true, NOW)
    await store.saveSnapshot('t1', SNAP)
    await store.setWatching('t1', true, NOW)
    expect((await store.listWatched()).get('t1')).toEqual(SNAP)
    await store.setWatching('t1', false, NOW)
    await store.setWatching('t1', true, NOW)
    expect((await store.listWatched()).get('t1')).toBeNull()
  })

  it('never writes a snapshot for a task no longer watched', async () => {
    await store.saveSnapshot('t1', SNAP)
    expect(await store.listWatched()).toEqual(new Map())
  })

  it('reads an unreadable snapshot as none', async () => {
    await store.setWatching('t1', true, NOW)
    raw.prepare("UPDATE task_pr_watch SET snapshot_json = '{oops' WHERE task_id = 't1'").run()
    expect((await store.listWatched()).get('t1')).toBeNull()
  })

  it('goes with its task', async () => {
    await store.setWatching('t1', true, NOW)
    raw.prepare("DELETE FROM tasks WHERE id = 't1'").run()
    expect(await store.listWatched()).toEqual(new Map())
  })
})

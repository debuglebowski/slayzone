/**
 * Deleting or archiving a task stops its agents, from the server — whatever client
 * asked, and whether or not a tab of it was open anywhere.
 *
 * Two halves, each asserted here at the op:
 *  - terminals: `killPtysByTaskId` (the hub's pty-manager, routed to the computer that
 *    runs them) and `removeTaskProcesses`, called by the op itself;
 *  - chats: the task's `chat_task_lifecycle` row turns `paused` (archive) or `deleted`
 *    (delete), written by DB triggers in the same transaction. The hub delivers that
 *    state to every computer of the task, which closes the chats there (and its ptys)
 *    — `hub-lifecycle.test.ts` / `computer-runtime.test.ts` cover that delivery.
 */
import { afterEach, expect, test } from 'vitest'
import { createTestHarness, type TestHarness } from '../../../../../shared/test-utils/ipc-harness'
import { archiveTaskOp } from './archive'
import { archiveTasksOp } from './archive-many'
import { deleteTaskOp } from './delete'
import { deleteManyTasksOp } from './delete-many'
import { configureTaskRuntimeAdapters } from './shared'

const fixtures: TestHarness[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.cleanup()
})

async function fixture() {
  const h = await createTestHarness()
  fixtures.push(h)
  const root = h.tmpDir()
  const killed: string[] = []
  const processesRemoved: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => root,
    killPtysByTaskId: (id) => {
      killed.push(id)
    },
    removeTaskProcesses: (id) => {
      processesRemoved.push(id)
    }
  })
  h.db.prepare("INSERT INTO projects(id,name,color) VALUES('p','p','#000000')").run()
  const insert = h.db.prepare('INSERT INTO tasks(id,project_id,title,parent_id) VALUES(?,?,?,?)')
  insert.run('parent', 'p', 'parent', null)
  insert.run('child', 'p', 'child', 'parent')
  insert.run('other', 'p', 'other', null)
  const lifecycle = (id: string) =>
    (
      h.db.prepare('SELECT state FROM chat_task_lifecycle WHERE task_id=?').get(id) as
        | { state: string }
        | undefined
    )?.state
  return { h, killed, processesRemoved, lifecycle }
}

test('delete kills the task terminals and marks its chats deleted', async () => {
  const { h, killed, lifecycle } = await fixture()
  expect(lifecycle('parent')).toBe('active')
  await deleteTaskOp(h.slayDb, 'parent', {})
  expect(killed).toEqual(['parent'])
  expect(lifecycle('parent')).toBe('deleted')
  // Subtasks survive a delete (re-parented), so their agents keep running.
  expect(lifecycle('child')).toBe('active')
  expect(lifecycle('other')).toBe('active')
})

test('delete-many kills every deleted task terminals and marks their chats deleted', async () => {
  const { h, killed, lifecycle } = await fixture()
  await deleteManyTasksOp(h.slayDb, ['parent', 'other'], {})
  expect([...killed].sort()).toEqual(['other', 'parent'])
  expect(lifecycle('parent')).toBe('deleted')
  expect(lifecycle('other')).toBe('deleted')
  expect(lifecycle('child')).toBe('active')
})

test('archive stops the task and its subtasks: terminals, processes, chats', async () => {
  const { h, killed, processesRemoved, lifecycle } = await fixture()
  await archiveTaskOp(h.slayDb, 'parent', {})
  expect([...killed].sort()).toEqual(['child', 'parent'])
  expect([...processesRemoved].sort()).toEqual(['child', 'parent'])
  expect(lifecycle('parent')).toBe('paused')
  expect(lifecycle('child')).toBe('paused')
  expect(lifecycle('other')).toBe('active')
})

test('archive-many stops every archived task', async () => {
  const { h, killed, lifecycle } = await fixture()
  await archiveTasksOp(h.slayDb, { ids: ['other', 'child'] }, {})
  expect([...killed].sort()).toEqual(['child', 'other'])
  expect(lifecycle('other')).toBe('paused')
  expect(lifecycle('child')).toBe('paused')
  expect(lifecycle('parent')).toBe('active')
})

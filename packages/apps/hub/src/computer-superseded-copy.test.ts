import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, test, vi } from 'vitest'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness'
import { createDbChatDataOps } from '@slayzone/terminal/server'
import { taskSessionStore } from './test-session-store'
import { createFixtureChatRuntime } from '../../computer/src/project-scope.fixture'
import { createComputerChatServices } from './computer-chat'

/**
 * A chat moved to another computer: the hub owns it there at a newer epoch. The
 * computer it left still holds its older copy (offline when told to let go, or never
 * told). Each reconnect used to refuse that copy ("Chat tab has another active
 * owner"), forever. Now the hub tells the computer to forget it: the copy goes (no
 * tombstone), and the next reconnect is clean.
 */

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

test('a computer holding the older copy of a chat that moved away forgets it on reconnect', async () => {
  const h = await createTestHarness(),
    dir = mkdtempSync(join(realpathSync(tmpdir()), 'chat-superseded-'))
  roots.push(dir)
  const pc = createFixtureChatRuntime({
    taskFolder: (taskId) => {
      const folder = join(dir, 'tasks', taskId)
      mkdirSync(folder, { recursive: true })
      return folder
    },
    stateDir: join(dir, 'pc'),
    hubScope: 'hub',
    computerId: () => 'pc',
    getProjectPaths: () => null,
    ctx: {
      config: {
        hubUrl: 'ws://hub/computers',
        name: 'pc',
        allowedRoots: [realpathSync(tmpdir())],
        capabilities: ['proc']
      },
      dialer: { notify: () => true },
      log: () => {}
    }
  })
  try {
    h.db.prepare("INSERT INTO projects(id,name,color) VALUES('p','P','#000')").run()
    h.db.prepare("INSERT INTO tasks(id,project_id,title,has_worktree) VALUES('t','p','T',1)").run()
    h.db
      .prepare(
        "INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','t','claude-chat',0)"
      )
      .run()
    const kinds: string[] = []
    const failures: string[] = []
    const chat = createComputerChatServices({
      db: h.slayDb,
      legacyData: {
        ...createDbChatDataOps(h.slayDb, taskSessionStore),
        buildMcpEnv: async () => ({})
      },
      attachments: { read: async () => new Uint8Array() },
      request: async (_pc, raw) => {
        kinds.push(String((raw as { kind?: unknown }).kind))
        return pc.request(raw)
      },
      resolveComputer: async () => 'pc',
      defaultComputer: async () => 'pc',
      hasLiveTask: async () => false
    })
    await chat.relay.ops.saveTabDraft('tab', { text: 'draft', attachments: [] })
    const owner = (await chat.ownership.forTab('tab'))!
    const inventory = async () =>
      ((await pc.request({ kind: 'inventory' })) as Array<{ identity: { id: string } }>).map(
        (e) => e.identity.id
      )
    expect(await inventory()).toContain(owner.id)
    // The chat moved to computer `dev` (a newer epoch there); `pc` was never told.
    h.db
      .prepare("UPDATE chat_ownership SET computer_id='dev',epoch=epoch+1 WHERE id=?")
      .run(owner.id)
    const errors = vi.spyOn(console, 'error').mockImplementation((...args) => {
      failures.push(args.map(String).join(' '))
    })
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const reconnect = async () => {
      chat.invalidateRecovery('pc')
      await chat.recoverComputer('pc')
    }
    await reconnect()
    expect(kinds).toContain('conversation.forget')
    expect(failures.filter((f) => f.includes(owner.id))).toEqual([])
    expect(await inventory()).not.toContain(owner.id)
    expect(await chat.ownership.get(owner.id)).toMatchObject({
      computerId: 'dev',
      epoch: owner.epoch + 1,
      state: 'active'
    })
    // The next reconnect has nothing left to refuse or forget.
    kinds.length = 0
    await reconnect()
    expect(kinds).not.toContain('conversation.forget')
    expect(failures.filter((f) => f.includes(owner.id))).toEqual([])
    errors.mockRestore()
  } finally {
    await pc.close()
    h.cleanup()
  }
})

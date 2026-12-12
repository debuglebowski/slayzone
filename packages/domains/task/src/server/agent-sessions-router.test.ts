/**
 * `agentSessions.current` (S8): the main tab's current conversation as the task's
 * computer answers it. "None" (null) and "cannot be asked" (its computer offline)
 * are different answers: the task page shows the "detect the session" / "resume
 * won't work" banners only for "none", and records a detected id only against a
 * known current one. Offline is a PRECONDITION_FAILED, like the sessions list.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { agentSessionsRouter } from './agent-sessions-router'
import { setTaskSessionLedger, type SessionLedgerClient } from './ops'

let online = true
let current: string | null = null
let mainTab: string | null = null
let receivedTab: string | undefined
const session = (conversationId: string, ownerTabId: string, isCurrent: boolean) => ({
  conversationId,
  ownerTabId,
  isCurrent,
  lastActiveAt: 100
})
setTaskSessionLedger({
  forTask: async () => (online ? 'pc' : null),
  sessionModesInScope: async () => ['codex-chat', 'claude-chat'],
  listTaskSessionRows: async (_taskId: string, mode: string) => ({
    rows:
      mode === 'codex-chat'
        ? [
            session('current', 'other', true),
            session('cleared', 'other', false),
            session('unrelated', 't', false)
          ]
        : [session('older-provider', 'other', true)]
  }),
  store: {
    getCurrentConversationId: async (
      _computer: string,
      _task: string,
      _mode: string,
      tab?: string
    ) => {
      receivedTab = tab
      return current
    }
  }
} as unknown as SessionLedgerClient)

const caller = agentSessionsRouter.createCaller({
  db: {
    prepare: () => ({ all: async () => [] }),
    get: async (sql: string) =>
      sql.includes('terminal_tabs')
        ? { mode: 'codex-chat' }
        : { id: 't', main_agent_tab_id: mainTab }
  },
  dataRoot: ''
} as never)

afterEach(() => {
  online = true
  current = null
  mainTab = null
  receivedTab = undefined
})

describe('agentSessions.current', () => {
  it('its computer answers: the current id, or null for none', async () => {
    current = 'conv-1'
    expect(await caller.current({ taskId: 't', agentId: 'codex' })).toBe('conv-1')
    current = null
    expect(await caller.current({ taskId: 't', agentId: 'codex' })).toBeNull()
  })

  it('resolves the selected main tab and honors an explicit tab', async () => {
    mainTab = 'promoted'
    await caller.current({ taskId: 't', agentId: 'codex' })
    expect(receivedTab).toBe('promoted')
    await caller.current({ taskId: 't', agentId: 'codex', tabId: 'other' })
    expect(receivedTab).toBe('other')
  })

  it('its computer offline: PRECONDITION_FAILED, never "no session"', async () => {
    online = false
    await expect(caller.current({ taskId: 't', agentId: 'codex' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED'
    })
  })
})

describe('agentSessions.forTab', () => {
  it('includes cleared conversations and prior providers of that tab only', async () => {
    const rows = await caller.forTab({ taskId: 't', tabId: 'other' })
    expect(rows.map((row) => [row.conversationId, row.mode])).toEqual([
      ['cleared', 'codex-chat'],
      ['older-provider', 'claude-chat']
    ])
  })
})

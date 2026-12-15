// @vitest-environment jsdom
// Pins what the effort pill shows: the session's effort > the saved one > the
// effort the CLI itself runs (Codex reports it at thread start) > the fallback;
// and that it re-reads when the model changes (a switch may step the effort down)
// and when a session starts (the CLI's own effort arrives with it).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

const m = vi.hoisted(() => {
  const getInfo = vi.fn<(input: { tabId: string; mode?: string }) => Promise<unknown>>()
  const getEffort = vi.fn<(input: { taskId: string; mode: string }) => Promise<unknown>>()
  const setEffort = vi.fn<(input: Record<string, unknown>) => Promise<unknown>>()
  return {
    getInfo,
    getEffort,
    setEffort,
    toast: vi.fn(),
    client: {
      chat: {
        getInfo: { query: getInfo },
        getEffort: { query: getEffort },
        setEffort: { mutate: setEffort }
      }
    }
  }
})

vi.mock('../trpc', () => ({ useTRPCClient: () => m.client }))
vi.mock('@slayzone/ui', async () => ({
  ...(await vi.importActual<object>('../../../../../shared/ui/src/use-stable-callback')),
  toast: m.toast
}))

import { useChatEffort } from './useChatEffort'

type Props = Parameters<typeof useChatEffort>[0]
const base: Props = {
  taskId: 'task1',
  mode: 'codex-chat',
  tabId: 'tab1',
  cwd: '/repo',
  settingsGeneration: 0,
  chatModel: 'gpt-6.2-sol',
  sessionKey: null
}

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })

async function setup(over: Partial<Props> = {}) {
  const hook = renderHook((props: Props) => useChatEffort(props), {
    initialProps: { ...base, ...over }
  })
  await flush()
  return hook
}

beforeEach(() => {
  m.getInfo.mockReset()
  m.getEffort.mockReset()
  m.setEffort.mockReset()
})
afterEach(cleanup)

describe('useChatEffort', () => {
  it('nothing chosen: shows the effort the CLI runs (Codex config.toml), not a made-up Medium', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: null, cliEffort: 'xhigh' })
    m.getEffort.mockResolvedValue(null)
    const hook = await setup()
    expect(hook.result.current.chatEffort).toBe('xhigh')
  })

  it('nothing chosen and nothing reported: the fallback', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: null })
    m.getEffort.mockResolvedValue(null)
    const hook = await setup()
    expect(hook.result.current.chatEffort).toBe('medium')
  })

  it('a saved effort wins over the CLI’s own', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: null, cliEffort: 'xhigh' })
    m.getEffort.mockResolvedValue('low')
    const hook = await setup()
    expect(hook.result.current.chatEffort).toBe('low')
  })

  it('re-reads when the model changes (the switch may step the effort down)', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: 'ultra' })
    const hook = await setup()
    expect(hook.result.current.chatEffort).toBe('ultra')
    m.getInfo.mockResolvedValue({ chatEffort: 'max' })
    hook.rerender({ ...base, chatModel: 'gpt-6-luna' })
    await flush()
    expect(hook.result.current.chatEffort).toBe('max')
  })

  it('re-reads when a session starts (the CLI reports its own effort then)', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: null })
    m.getEffort.mockResolvedValue(null)
    const hook = await setup()
    expect(hook.result.current.chatEffort).toBe('medium')
    m.getInfo.mockResolvedValue({ chatEffort: null, cliEffort: 'xhigh' })
    hook.rerender({ ...base, sessionKey: 'thread-1' })
    await flush()
    expect(hook.result.current.chatEffort).toBe('xhigh')
  })
})

// @vitest-environment jsdom
// Pins the chosen effort the pill shows: the session's > the saved one; null when
// none is chosen (the panel then shows the CLI's own, `state.cliEffort`); and that
// it re-reads when the model changes (a Codex switch may step the effort down).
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
  chatModel: 'gpt-6.2-sol'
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
  it('nothing chosen: null, never a made-up Medium', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: null })
    m.getEffort.mockResolvedValue(null)
    const hook = await setup()
    expect(hook.result.current.chatEffort).toBeNull()
  })

  it('a saved effort when the session has none', async () => {
    m.getInfo.mockResolvedValue({ chatEffort: null })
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
})

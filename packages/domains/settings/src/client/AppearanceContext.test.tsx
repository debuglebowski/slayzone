// @vitest-environment jsdom
// Pins AppearanceProvider: it turns the settings snapshot into the appearance values
// every screen reads, refetches on a settings-revision bump and on the
// 'sz:settings-changed' event, migrates the legacy notes line spacing once, and hands
// consumers the loaded values without an extra render on the defaults.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createContext, useContext, type ReactNode } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

let snapshot: Record<string, string> = {}
let fetches = 0
let mutations: Array<{ key: string; value: string }> = []
/** When set, the save waits on it: lets a test look at the UI mid-save. */
let saveGate: Promise<void> | null = null

// One stable proxy: queryOptions/mutationOptions objects as react-query's tRPC adapter
// returns them.
const trpc = {
  settings: {
    getAll: {
      queryKey: () => ['settings.getAll'],
      queryOptions: () => ({
        queryKey: ['settings.getAll'],
        queryFn: async () => {
          fetches += 1
          return { ...snapshot }
        }
      })
    },
    set: {
      mutationOptions: () => ({
        mutationFn: async (input: { key: string; value: string }) => {
          if (saveGate) await saveGate
          mutations.push(input)
        }
      })
    }
  }
}
// The domain's typed view (`./trpc`) re-exports the runtime; point it at this mock.
vi.mock('./trpc', async () => await import('@slayzone/transport/client'))
// A nested "hub scope" swaps the ambient client, as `<HubScope>` does in the app.
let remoteMutations: Array<{ key: string; value: string }> = []
const remoteTrpc = {
  settings: {
    set: {
      mutationOptions: () => ({
        mutationFn: async (input: { key: string; value: string }) => {
          remoteMutations.push(input)
        }
      })
    }
  }
}
const AmbientTrpc = createContext<unknown>(trpc)
/** This device's client host snapshot (`useClientSettings`): its region. */
let clientSettings: { systemLocale: string | null } | null = null
/** The device-kept `date_time_format` (`readDeviceSetting`), before the hub answers. */
let storedDateFormat: string | null = null
vi.mock('@slayzone/transport/client', () => ({
  useTRPC: () => useContext(AmbientTrpc),
  useClientSettings: () => clientSettings,
  readDeviceSetting: (_storage: unknown, key: string) =>
    key === 'date_time_format' ? storedDateFormat : null,
  loadClientSettings: async () => clientSettings
}))
vi.mock(
  '@slayzone/ui',
  async () => await vi.importActual('../../../../shared/ui/src/AppearanceContext')
)

const { AppearanceProvider } = await import('./AppearanceContext')
const { getDateLocale, setDateLocale, formatTime } = await import('@slayzone/date-format')
const { useAppearance, useSetAppearanceSetting, appearanceDefaults } = await import(
  '../../../../shared/ui/src/AppearanceContext'
)

type Seen = { terminalFontSize: number; notesReadability: string; diffWrap: boolean }
let seen: Seen[] = []
let chatAppearance = appearanceDefaults
function Consumer() {
  const a = useAppearance()
  chatAppearance = a
  seen.push({
    terminalFontSize: a.terminalFontSize,
    notesReadability: a.notesReadability,
    diffWrap: a.diffWrap
  })
  return null
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
  })
}

function renderProvider(revision = 0) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const ui = (rev: number) => (
    <QueryClientProvider client={queryClient}>
      <AppearanceProvider settingsRevision={rev}>
        <Consumer />
      </AppearanceProvider>
    </QueryClientProvider>
  )
  const r = render(ui(revision))
  return { ...r, rerenderRevision: (rev: number) => r.rerender(ui(rev)) }
}

beforeEach(() => {
  snapshot = {}
  fetches = 0
  mutations = []
  remoteMutations = []
  saveGate = null
  seen = []
  clientSettings = null
  storedDateFormat = null
  setDateLocale(undefined)
})
afterEach(() => cleanup())

describe('AppearanceProvider', () => {
  it('starts on the defaults, then hands consumers the parsed settings', async () => {
    snapshot = { terminal_font_size: '17', diff_wrap: '1' }
    renderProvider()
    expect(seen[0].terminalFontSize).toBe(appearanceDefaults.terminalFontSize)
    await flush()
    expect(seen.at(-1)).toEqual({
      terminalFontSize: 17,
      notesReadability: 'normal',
      diffWrap: true
    })
  })

  it('once loaded, consumers never render the defaults again', async () => {
    snapshot = { terminal_font_size: '17' }
    renderProvider()
    await flush()
    const firstLoaded = seen.findIndex((s) => s.terminalFontSize === 17)
    expect(firstLoaded).toBeGreaterThan(-1)
    expect(seen.slice(firstLoaded).map((s) => s.terminalFontSize)).toEqual(
      seen.slice(firstLoaded).map(() => 17)
    )
  })

  it('refetches on a revision bump and on sz:settings-changed', async () => {
    snapshot = { terminal_font_size: '15' }
    const { rerenderRevision } = renderProvider(0)
    await flush()
    const base = fetches
    snapshot = { terminal_font_size: '19' }
    rerenderRevision(1)
    await flush()
    expect(fetches).toBeGreaterThan(base)
    expect(seen.at(-1)?.terminalFontSize).toBe(19)

    snapshot = { terminal_font_size: '21' }
    const before = fetches
    await act(async () => {
      window.dispatchEvent(new CustomEvent('sz:settings-changed'))
    })
    await flush()
    expect(fetches).toBeGreaterThan(before)
    expect(seen.at(-1)?.terminalFontSize).toBe(21)
  })

  it('passes children updates through and keeps listening across re-renders', async () => {
    snapshot = { terminal_font_size: '15' }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ui = (label: string) => (
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider settingsRevision={0}>
          <Consumer />
          <span data-testid="label">{label}</span>
        </AppearanceProvider>
      </QueryClientProvider>
    )
    const r = render(ui('a'))
    await flush()
    r.rerender(ui('b'))
    expect(r.getByTestId('label').textContent).toBe('b')

    snapshot = { terminal_font_size: '23' }
    await act(async () => {
      window.dispatchEvent(new CustomEvent('sz:settings-changed'))
    })
    await flush()
    expect(seen.at(-1)?.terminalFontSize).toBe(23)
  })

  it('migrates notes_line_spacing to notes_readability once', async () => {
    snapshot = { notes_line_spacing: 'compact' }
    renderProvider()
    await flush()
    expect(seen.at(-1)?.notesReadability).toBe('compact')
    expect(mutations).toEqual([
      { key: 'notes_readability', value: 'compact' },
      { key: 'notes_line_spacing', value: '' }
    ])
  })
})

describe('setAppearanceSetting', () => {
  it('writes to the hub the appearance is read from, even inside another hub scope', async () => {
    snapshot = { chat_compact_spacing: '0' }
    let write: ((key: string, value: string) => Promise<void>) | undefined
    function RemoteChild(): null {
      write = useSetAppearanceSetting()
      return null
    }
    const RemoteScope = ({ children }: { children: ReactNode }) => (
      <AmbientTrpc.Provider value={remoteTrpc}>{children}</AmbientTrpc.Provider>
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider settingsRevision={0}>
          <Consumer />
          <RemoteScope>
            <RemoteChild />
          </RemoteScope>
        </AppearanceProvider>
      </QueryClientProvider>
    )
    await flush()
    expect(chatAppearance.chatCompactSpacing).toBe(false)

    const changed = vi.fn()
    window.addEventListener('sz:settings-changed', changed)
    await act(async () => {
      const done = write!('chat_compact_spacing', '1')
      snapshot = { chat_compact_spacing: '1' }
      await done
    })
    // React Query delivers the new data to components on a later tick: let it land.
    await flush()
    window.removeEventListener('sz:settings-changed', changed)

    expect(mutations).toEqual([{ key: 'chat_compact_spacing', value: '1' }])
    expect(remoteMutations).toEqual([])
    expect(chatAppearance.chatCompactSpacing).toBe(true)
    expect(changed).toHaveBeenCalled()
  })

  it('flips the appearance before the save lands', async () => {
    snapshot = { chat_wrap_code: '0' }
    let write: ((key: string, value: string) => Promise<void>) | undefined
    function Writer(): null {
      write = useSetAppearanceSetting()
      return null
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider settingsRevision={0}>
          <Consumer />
          <Writer />
        </AppearanceProvider>
      </QueryClientProvider>
    )
    await flush()
    let release!: () => void
    saveGate = new Promise((r) => (release = r))
    let done: Promise<void> | undefined
    act(() => {
      done = write!('chat_wrap_code', '1')
    })
    await flush()
    expect(mutations).toEqual([])
    expect(chatAppearance.chatWrapCode).toBe(true)
    snapshot = { chat_wrap_code: '1' }
    release()
    await act(async () => {
      await done
    })
    expect(mutations).toEqual([{ key: 'chat_wrap_code', value: '1' }])
    expect(chatAppearance.chatWrapCode).toBe(true)
  })
})

describe('chat display preferences', () => {
  it('migrates activity preferences while allowing the preview to be independent', async () => {
    snapshot = {
      chat_show_tool_call_summary: '0',
      chat_show_latest_tool_call: '1',
      chat_show_thinking: '0',
      chat_final_only: '1'
    }
    renderProvider()
    await flush()
    expect(chatAppearance).toMatchObject({
      chatShowActivities: false,
      chatPreviewLatestActivity: true,
      chatShowActivityMessages: false,
      chatShowThinking: false,
      chatShowActivityTools: true
    })
  })

  it('shows messages outside Activities only when turned on', async () => {
    renderProvider()
    await flush()
    expect(chatAppearance.chatShowMessagesOutsideActivities).toBe(false)
    cleanup()
    snapshot = { chat_show_messages_outside_activities: '1' }
    renderProvider()
    await flush()
    expect(chatAppearance.chatShowMessagesOutsideActivities).toBe(true)
  })

  it('reads independent tool summary and latest call preferences', async () => {
    snapshot = { chat_show_tool_call_summary: '0', chat_show_latest_tool_call: '1' }
    renderProvider()
    await flush()
    expect(chatAppearance.chatShowToolCallSummary).toBe(false)
    expect(chatAppearance.chatShowLatestToolCall).toBe(true)
  })

  it('preserves the previous tool and message display choices', async () => {
    snapshot = { chat_tool_visibility: 'none' }
    renderProvider()
    await flush()
    expect(chatAppearance.chatShowToolCallSummary).toBe(false)
    expect(chatAppearance.chatFinalOnly).toBe(true)
    expect(chatAppearance.chatShowLatestToolCall).toBe(true)
  })

  it('allows new preferences to override the previous display choices', async () => {
    snapshot = {
      chat_tool_visibility: 'none',
      chat_show_tool_call_summary: '1',
      chat_final_only: '0'
    }
    renderProvider()
    await flush()
    expect(chatAppearance.chatShowToolCallSummary).toBe(true)
    expect(chatAppearance.chatFinalOnly).toBe(false)
  })

  it.each([
    [{}, 'all'],
    [{ chat_show_tools: '0' }, 'recent'],
    [{ chat_show_tools: '0', chat_show_last_message_tools: '0' }, 'none'],
    [{ chat_tool_visibility: 'errors' }, 'errors']
  ])('reads tool visibility from %j as %s', async (settings, expected) => {
    snapshot = settings as Record<string, string>
    renderProvider()
    await flush()
    expect(chatAppearance.chatToolVisibility).toBe(expected)
    expect(chatAppearance.chatShowTools).toBe(expected === 'all')
    expect(chatAppearance.chatShowLastMessageTools).toBe(expected === 'recent')
  })

  it('chat font size follows the terminal font size until set on its own', async () => {
    snapshot = { terminal_font_size: '15' }
    renderProvider()
    await flush()
    expect(chatAppearance.chatFontSize).toBe(15)
    cleanup()
    snapshot = { terminal_font_size: '15', chat_font_size: '18' }
    renderProvider()
    await flush()
    expect(chatAppearance.chatFontSize).toBe(18)
  })

  it('reads advanced settings and preserves existing defaults', async () => {
    snapshot = {
      chat_show_thinking: '0',
      chat_wrap_code: '1',
      chat_compact_spacing: '1',
      chat_auto_scroll: '0'
    }
    renderProvider()
    await flush()
    expect(chatAppearance).toMatchObject({
      chatShowThinking: false,
      chatWrapCode: true,
      chatCompactSpacing: true,
      chatAutoScroll: false
    })
  })

  describe('date & time locale', () => {
    const twoPm = new Date(2026, 11, 10, 14, 0)

    it('follows the system region by default, app-wide and in the context', async () => {
      clientSettings = { systemLocale: 'en-SE' }
      renderProvider()
      await flush()
      expect(chatAppearance.dateLocale).toBe('en-SE')
      expect(getDateLocale()).toBe('en-SE')
      expect(formatTime(twoPm)).toBe('14:00')
    })

    it('"system" is the same as unset', async () => {
      clientSettings = { systemLocale: 'en-SE' }
      snapshot = { date_time_format: 'system' }
      renderProvider()
      await flush()
      expect(getDateLocale()).toBe('en-SE')
    })

    it('the setting overrides the system region', async () => {
      clientSettings = { systemLocale: 'en-SE' }
      snapshot = { date_time_format: 'en-US' }
      renderProvider()
      await flush()
      expect(chatAppearance.dateLocale).toBe('en-US')
      expect(formatTime(twoPm)).toBe('2:00 PM')
    })

    it('before the hub answers, the choice kept on this device stands in', () => {
      clientSettings = { systemLocale: 'en-US' }
      storedDateFormat = 'en-GB'
      renderProvider()
      expect(getDateLocale()).toBe('en-GB')
    })

    it('children rendered in the same pass already format in the new locale', async () => {
      clientSettings = { systemLocale: 'en-US' }
      const times: string[] = []
      function Clock() {
        useAppearance()
        times.push(formatTime(twoPm))
        return null
      }
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      snapshot = { date_time_format: 'en-SE' }
      render(
        <QueryClientProvider client={queryClient}>
          <AppearanceProvider settingsRevision={0}>
            <Clock />
          </AppearanceProvider>
        </QueryClientProvider>
      )
      await flush()
      expect(times[0]).toBe('2:00 PM')
      expect(times.at(-1)).toBe('14:00')
    })
  })
})

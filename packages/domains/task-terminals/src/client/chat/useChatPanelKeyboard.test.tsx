// @vitest-environment jsdom
// Shift+Tab cycles the permission modes of the panel's CURRENT agent. A
// chat tab keeps its panel mounted across a provider switch (keyed by tab id),
// so a `mode` change alone must reach the listener.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import { nextAgentMode, type AgentMode } from '@slayzone/ui'
import { chatModesForMode } from '@slayzone/terminal-contracts'
import { PaneAutoFocusContext } from '../pane-auto-focus'
import { useChatPanelKeyboard, type UseChatPanelKeyboardOpts } from './useChatPanelKeyboard'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('useChatPanelKeyboard Shift+Tab', () => {
  it('cycles the modes of the current agent', () => {
    const root = document.createElement('div')
    const input = document.createElement('input')
    root.appendChild(input)
    document.body.appendChild(root)
    input.focus()

    const handleModeChange = vi.fn(() => Promise.resolve())
    const chatMode = 'plan' as AgentMode
    const base: Omit<UseChatPanelKeyboardOpts, 'mode'> = {
      panelRef: { current: root },
      scrollRef: Object.assign(() => {}, { current: null }) as never,
      search: { requestOpen: () => {} },
      inFlight: false,
      chatMode,
      handleModeChange,
      autoCapability: { optedIn: false } as never,
      autocomplete: { show: false },
      handleStop: () => {}
    }
    const { rerender } = renderHook((o: UseChatPanelKeyboardOpts) => useChatPanelKeyboard(o), {
      initialProps: { ...base, mode: 'claude-chat' }
    })
    rerender({ ...base, mode: 'codex-chat' })

    const expected = nextAgentMode(chatMode, false, chatModesForMode('codex-chat') as AgentMode[])
    expect(expected).not.toBe(
      nextAgentMode(chatMode, false, chatModesForMode('claude-chat') as AgentMode[])
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))
    expect(handleModeChange).toHaveBeenCalledWith(expected)
  })
})

describe('useChatPanelKeyboard with a pending prompt', () => {
  function setup(promptHandler: (e: KeyboardEvent) => boolean) {
    const root = document.createElement('div')
    const composer = document.createElement('textarea')
    root.appendChild(composer)
    document.body.appendChild(root)
    composer.focus()
    const handleStop = vi.fn()
    const handleModeChange = vi.fn(() => Promise.resolve())
    renderHook(() =>
      useChatPanelKeyboard({
        panelRef: { current: root },
        scrollRef: Object.assign(() => {}, { current: null }) as never,
        search: { requestOpen: () => {} },
        inFlight: true,
        chatMode: 'auto-accept',
        handleModeChange,
        autoCapability: { optedIn: false } as never,
        autocomplete: { show: false },
        handleStop,
        mode: 'claude-chat',
        promptKeysRef: { current: promptHandler }
      })
    )
    return { handleStop, handleModeChange }
  }

  it('the prompt gets the key first: Esc answers the prompt instead of stopping the turn', () => {
    const seen: string[] = []
    const { handleStop } = setup((e) => {
      seen.push(e.key)
      return e.key === 'Escape'
    })
    const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(esc)
    expect(seen).toEqual(['Escape'])
    expect(esc.defaultPrevented).toBe(true)
    expect(handleStop).not.toHaveBeenCalled()
  })

  it('keys the prompt leaves alone keep their panel meaning', () => {
    const { handleStop } = setup(() => false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(handleStop).toHaveBeenCalled()
  })
})

describe('useChatPanelKeyboard Esc Esc (the TUI double-Esc: rewind)', () => {
  function setup(
    over: Partial<UseChatPanelKeyboardOpts> & { focus?: 'composer' | 'other-input' } = {}
  ) {
    const root = document.createElement('div')
    const composer = document.createElement('textarea')
    const other = document.createElement('input')
    root.append(composer, other)
    document.body.appendChild(root)
    ;(over.focus === 'other-input' ? other : composer).focus()
    const onDoubleEscape = vi.fn()
    const onClearDraft = vi.fn()
    const handleStop = vi.fn()
    renderHook(() =>
      useChatPanelKeyboard({
        panelRef: { current: root },
        scrollRef: Object.assign(() => {}, { current: null }) as never,
        search: { requestOpen: () => {} },
        inFlight: false,
        chatMode: 'auto-accept',
        handleModeChange: () => Promise.resolve(),
        autoCapability: { optedIn: false } as never,
        autocomplete: { show: false },
        handleStop,
        mode: 'claude-chat',
        composerRef: { current: composer },
        draftEmpty: true,
        onDoubleEscape,
        onClearDraft,
        ...over
      })
    )
    return { onDoubleEscape, onClearDraft, handleStop }
  }
  const esc = () => {
    const e = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(e)
    return e
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('two Escs within 800 ms, idle, empty composer: opens rewind once', () => {
    vi.useFakeTimers()
    const { onDoubleEscape, handleStop } = setup()
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(esc().defaultPrevented).toBe(true)
    expect(onDoubleEscape).toHaveBeenCalledTimes(1)
    // A third Esc starts a new pair.
    esc()
    expect(onDoubleEscape).toHaveBeenCalledTimes(1)
    expect(handleStop).not.toHaveBeenCalled()
  })

  it('too slow, or another key in between: no rewind', () => {
    vi.useFakeTimers()
    const { onDoubleEscape } = setup()
    esc()
    vi.advanceTimersByTime(900)
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
    vi.advanceTimersByTime(900)
    esc()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })

  it('nonempty composer: Esc Esc clears the draft instead of rewinding', () => {
    const { onDoubleEscape, onClearDraft, handleStop } = setup({ draftEmpty: false })
    esc()
    expect(onClearDraft).not.toHaveBeenCalled()
    esc()
    expect(onClearDraft).toHaveBeenCalledOnce()
    expect(onDoubleEscape).not.toHaveBeenCalled()
    expect(handleStop).not.toHaveBeenCalled()
  })

  it('a turn running: Esc stops it, never rewinds', () => {
    const { onDoubleEscape, handleStop } = setup({ inFlight: true })
    esc()
    esc()
    expect(handleStop).toHaveBeenCalledTimes(2)
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })

  it('clears drafts even when rewind is unavailable', () => {
    const { onClearDraft } = setup({ draftEmpty: false, onDoubleEscape: undefined })
    esc()
    esc()
    expect(onClearDraft).toHaveBeenCalledOnce()
  })

  it('holding Escape does not clear the draft', () => {
    const { onClearDraft } = setup({ draftEmpty: false })
    esc()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true }))
    expect(onClearDraft).not.toHaveBeenCalled()
  })

  it('another focused field cannot clear the composer', () => {
    const { onClearDraft } = setup({ draftEmpty: false, focus: 'other-input' })
    esc()
    esc()
    expect(onClearDraft).not.toHaveBeenCalled()
  })

  it('from another field (search, a queue edit): no rewind', () => {
    const { onDoubleEscape } = setup({ focus: 'other-input' })
    esc()
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })

  it('an open side question takes Esc first: it closes, the running turn keeps going', () => {
    const onDismissSideQuestion = vi.fn()
    const { handleStop, onDoubleEscape } = setup({ inFlight: true, onDismissSideQuestion })
    const e = esc()
    expect(onDismissSideQuestion).toHaveBeenCalledTimes(1)
    expect(e.defaultPrevented).toBe(true)
    expect(handleStop).not.toHaveBeenCalled()
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })

  it('a pending prompt answers Esc before the side question closes', () => {
    const onDismissSideQuestion = vi.fn()
    setup({ onDismissSideQuestion, promptKeysRef: { current: (e) => e.key === 'Escape' } })
    esc()
    expect(onDismissSideQuestion).not.toHaveBeenCalled()
  })

  it('a pending prompt takes Esc: no rewind', () => {
    const { onDoubleEscape } = setup({ promptKeysRef: { current: (e) => e.key === 'Escape' } })
    esc()
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })

  // The panel re-renders between the two presses (a streamed row, a new
  // callback identity from the parent): the gesture must survive it.
  function setupRerendering(over: Partial<UseChatPanelKeyboardOpts> = {}) {
    const root = document.createElement('div')
    const composer = document.createElement('textarea')
    root.append(composer)
    document.body.appendChild(root)
    composer.focus()
    const onDoubleEscape = vi.fn()
    const onClearDraft = vi.fn()
    const handleStop = vi.fn()
    const props = (p: Partial<UseChatPanelKeyboardOpts> = {}): UseChatPanelKeyboardOpts => ({
      panelRef: { current: root },
      scrollRef: Object.assign(() => {}, { current: null }) as never,
      // Fresh object / callback identities on every render, like an inline prop.
      search: { requestOpen: () => {} },
      inFlight: false,
      chatMode: 'auto-accept',
      handleModeChange: () => Promise.resolve(),
      autoCapability: { optedIn: false } as never,
      autocomplete: { show: false },
      handleStop: () => handleStop(),
      mode: 'claude-chat',
      composerRef: { current: composer },
      draftEmpty: true,
      onDoubleEscape: () => onDoubleEscape(),
      onClearDraft: () => onClearDraft(),
      ...over,
      ...p
    })
    const { rerender } = renderHook((o: UseChatPanelKeyboardOpts) => useChatPanelKeyboard(o), {
      initialProps: props()
    })
    return {
      onDoubleEscape,
      onClearDraft,
      handleStop,
      rerender: (p?: Partial<UseChatPanelKeyboardOpts>) => rerender(props(p))
    }
  }

  it('a re-render between the two Escs (new callback identities) keeps the gesture: rewind', () => {
    vi.useFakeTimers()
    const { onDoubleEscape, rerender } = setupRerendering()
    esc()
    vi.advanceTimersByTime(300)
    rerender()
    expect(esc().defaultPrevented).toBe(true)
    expect(onDoubleEscape).toHaveBeenCalledTimes(1)
  })

  it('a re-render between the two Escs keeps the draft-clear gesture too', () => {
    vi.useFakeTimers()
    const { onClearDraft, rerender } = setupRerendering({ draftEmpty: false })
    esc()
    vi.advanceTimersByTime(300)
    rerender()
    esc()
    expect(onClearDraft).toHaveBeenCalledTimes(1)
  })

  it('a re-render does not stretch the 800 ms window', () => {
    vi.useFakeTimers()
    const { onDoubleEscape, rerender } = setupRerendering()
    esc()
    vi.advanceTimersByTime(500)
    rerender()
    vi.advanceTimersByTime(400)
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })

  it('a turn ends between the two Escs: the first stopped it, the second only arms (no rewind)', () => {
    vi.useFakeTimers()
    const { onDoubleEscape, handleStop, rerender } = setupRerendering({ inFlight: true })
    esc()
    expect(handleStop).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(200)
    rerender({ inFlight: false })
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
    // A real pair after the stop does rewind.
    vi.advanceTimersByTime(200)
    esc()
    expect(onDoubleEscape).toHaveBeenCalledTimes(1)
    expect(handleStop).toHaveBeenCalledTimes(1)
  })

  it('autocomplete open: its Esc, no rewind', () => {
    const { onDoubleEscape } = setup({ autocomplete: { show: true } })
    esc()
    esc()
    expect(onDoubleEscape).not.toHaveBeenCalled()
  })
})

describe('useChatPanelKeyboard: jump between turns', () => {
  function setup() {
    const root = document.createElement('div')
    const composer = document.createElement('textarea')
    root.appendChild(composer)
    document.body.appendChild(root)
    composer.focus()
    const jumpTurn = vi.fn()
    const scrollTo = vi.fn()
    const unstick = vi.fn()
    renderHook(() =>
      useChatPanelKeyboard({
        panelRef: { current: root },
        scrollRef: Object.assign(() => {}, { current: { scrollTo } }) as never,
        search: { requestOpen: () => {} },
        inFlight: false,
        chatMode: 'auto-accept',
        handleModeChange: () => Promise.resolve(),
        autoCapability: { optedIn: false } as never,
        autocomplete: { show: false },
        handleStop: () => {},
        mode: 'claude-chat',
        jumpTurn,
        unstick
      })
    )
    return { jumpTurn, scrollTo, unstick, composer }
  }
  const press = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { cancelable: true, ...init })
    window.dispatchEvent(e)
    return e
  }

  it('Cmd+Alt+↑ / ↓ (mac) or Alt+PgUp / PgDn: previous / next turn, not top / bottom', () => {
    const { jumpTurn, scrollTo } = setup()
    expect(press({ key: 'ArrowUp', metaKey: true, altKey: true }).defaultPrevented).toBe(true)
    expect(jumpTurn).toHaveBeenLastCalledWith(-1)
    press({ key: 'ArrowDown', metaKey: true, altKey: true })
    expect(jumpTurn).toHaveBeenLastCalledWith(1)
    press({ key: 'PageUp', altKey: true })
    expect(jumpTurn).toHaveBeenLastCalledWith(-1)
    press({ key: 'PageDown', altKey: true })
    expect(jumpTurn).toHaveBeenLastCalledWith(1)
    expect(scrollTo).not.toHaveBeenCalled()
    // Cmd+↑ alone is still the top of the timeline.
    press({ key: 'ArrowUp', metaKey: true })
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(jumpTurn).toHaveBeenCalledTimes(4)
  })

  it('Cmd+↑ lets go of the end first (rows loading above must not pull the view back down)', () => {
    const { scrollTo, unstick } = setup()
    press({ key: 'ArrowUp', metaKey: true })
    expect(unstick).toHaveBeenCalledTimes(1)
    expect(unstick.mock.invocationCallOrder[0]).toBeLessThan(scrollTo.mock.invocationCallOrder[0])
  })

  it('Alt+↑ alone (queue reorder, caret moves) is not a turn jump', () => {
    const { jumpTurn } = setup()
    press({ key: 'ArrowUp', altKey: true })
    press({ key: 'PageUp' })
    expect(jumpTurn).not.toHaveBeenCalled()
  })
})

describe('useChatPanelKeyboard: Cmd+↓', () => {
  it('goes to the end through the follow lock (it follows again)', () => {
    const root = document.createElement('div')
    const composer = document.createElement('textarea')
    root.appendChild(composer)
    document.body.appendChild(root)
    composer.focus()
    const scrollToBottom = vi.fn()
    const scrollTo = vi.fn()
    renderHook(() =>
      useChatPanelKeyboard({
        panelRef: { current: root },
        scrollRef: Object.assign(() => {}, { current: { scrollTo } }) as never,
        search: { requestOpen: () => {} },
        inFlight: false,
        chatMode: 'auto-accept',
        handleModeChange: () => Promise.resolve(),
        autoCapability: { optedIn: false } as never,
        autocomplete: { show: false },
        handleStop: () => {},
        mode: 'claude-chat',
        scrollToBottom
      })
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', metaKey: true }))
    expect(scrollToBottom).toHaveBeenCalledTimes(1)
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('useChatPanelKeyboard: Cmd+↑ / ↓ in a text field move the caret first', () => {
  function setup(value: string, caret: number) {
    const root = document.createElement('div')
    const composer = document.createElement('textarea')
    composer.value = value
    root.appendChild(composer)
    document.body.appendChild(root)
    composer.focus()
    composer.setSelectionRange(caret, caret)
    const scrollToBottom = vi.fn()
    const scrollTo = vi.fn()
    const unstick = vi.fn()
    renderHook(() =>
      useChatPanelKeyboard({
        panelRef: { current: root },
        scrollRef: Object.assign(() => {}, { current: { scrollTo } }) as never,
        search: { requestOpen: () => {} },
        inFlight: false,
        chatMode: 'auto-accept',
        handleModeChange: () => Promise.resolve(),
        autoCapability: { optedIn: false } as never,
        autocomplete: { show: false },
        handleStop: () => {},
        mode: 'claude-chat',
        scrollToBottom,
        unstick
      })
    )
    return { composer, scrollTo, scrollToBottom, unstick }
  }
  const press = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { cancelable: true, ...init })
    window.dispatchEvent(e)
    return e
  }

  it("caret mid-text: Cmd+↑ / ↓ are the field's (native caret move), no timeline jump", () => {
    const { scrollTo, scrollToBottom, unstick } = setup('line one\nline two', 5)
    expect(press({ key: 'ArrowUp', metaKey: true }).defaultPrevented).toBe(false)
    expect(press({ key: 'ArrowDown', metaKey: true }).defaultPrevented).toBe(false)
    expect(press({ key: 'ArrowUp', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollToBottom).not.toHaveBeenCalled()
    expect(unstick).not.toHaveBeenCalled()
  })

  it('caret at the start: Cmd+↑ jumps the timeline; Cmd+↓ still moves the caret', () => {
    const { scrollTo, scrollToBottom } = setup('some text', 0)
    expect(press({ key: 'ArrowDown', metaKey: true }).defaultPrevented).toBe(false)
    expect(scrollToBottom).not.toHaveBeenCalled()
    expect(press({ key: 'ArrowUp', metaKey: true }).defaultPrevented).toBe(true)
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
  })

  it('caret at the end: Cmd+↓ jumps the timeline; Cmd+↑ still moves the caret', () => {
    const { scrollTo, scrollToBottom } = setup('some text', 9)
    expect(press({ key: 'ArrowUp', metaKey: true }).defaultPrevented).toBe(false)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(press({ key: 'ArrowDown', metaKey: true }).defaultPrevented).toBe(true)
    expect(scrollToBottom).toHaveBeenCalledTimes(1)
  })

  it('a selection is not "at the start/end": Cmd+↑ / ↓ collapse it natively', () => {
    const { composer, scrollTo, scrollToBottom } = setup('some text', 0)
    composer.setSelectionRange(0, 9)
    expect(press({ key: 'ArrowUp', metaKey: true }).defaultPrevented).toBe(false)
    expect(press({ key: 'ArrowDown', metaKey: true }).defaultPrevented).toBe(false)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollToBottom).not.toHaveBeenCalled()
  })

  it('empty composer: Cmd+↑ / ↓ jump the timeline (unchanged)', () => {
    const { scrollTo, scrollToBottom } = setup('', 0)
    expect(press({ key: 'ArrowUp', metaKey: true }).defaultPrevented).toBe(true)
    expect(press({ key: 'ArrowDown', metaKey: true }).defaultPrevented).toBe(true)
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(scrollToBottom).toHaveBeenCalledTimes(1)
  })
})

describe('useChatPanelKeyboard: many mounted chat panels (hidden tabs)', () => {
  // As in the app: a hidden tab's pane is `visibility: hidden` +
  // `content-visibility: hidden` (HIDDEN_PANE_CLASS), so its chat panel keeps a
  // box (offsetParent set) yet is not on screen (checkVisibility false). jsdom
  // has no layout; panels marked `data-visible` stand in for the ones on screen.
  function visibleIf(el: HTMLElement): void {
    Object.defineProperty(el, 'offsetParent', { configurable: true, get: () => document.body })
    Object.defineProperty(el, 'checkVisibility', {
      configurable: true,
      value: () => !!el.dataset.visible
    })
  }

  function mountPanels(count: number, visible: number[]) {
    const stops = Array.from({ length: count }, () => vi.fn())
    stops.forEach((handleStop, i) => {
      const root = document.createElement('div')
      root.setAttribute('data-chat-panel', '')
      if (visible.includes(i)) root.dataset.visible = '1'
      visibleIf(root)
      document.body.appendChild(root)
      renderHook(() =>
        useChatPanelKeyboard({
          panelRef: { current: root },
          scrollRef: Object.assign(() => {}, { current: null }) as never,
          search: { requestOpen: () => {} },
          inFlight: true,
          chatMode: 'auto-accept',
          handleModeChange: () => Promise.resolve(),
          autoCapability: { optedIn: false } as never,
          autocomplete: { show: false },
          handleStop,
          mode: 'claude-chat'
        })
      )
    })
    return stops
  }

  it('an outgoing page still painted during a slide cannot claim a body key', () => {
    const stops = mountPanels(2, [0, 1])
    const old = document.querySelector('[data-chat-panel]')!
    const page = document.createElement('div')
    page.setAttribute('inert', '')
    document.body.append(page)
    page.append(old)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(stops.map((stop) => stop.mock.calls.length)).toEqual([0, 1])
  })

  it('a composer still named active as its page becomes inert cannot stop its agent', () => {
    const [stop] = mountPanels(1, [0])
    const root = document.querySelector('[data-chat-panel]')!
    const input = document.createElement('textarea')
    root.append(input)
    input.focus()
    root.setAttribute('inert', '')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(stop).not.toHaveBeenCalled()
  })

  it('a panel asked to leave focus to its host cannot answer a prompt from body', () => {
    const root = document.createElement('div')
    root.setAttribute('data-chat-panel', '')
    root.dataset.visible = '1'
    visibleIf(root)
    const field = document.createElement('textarea')
    root.append(field)
    document.body.append(root)
    const prompt = vi.fn(() => true)
    renderHook(
      () =>
        useChatPanelKeyboard({
          panelRef: { current: root },
          scrollRef: Object.assign(() => {}, { current: null }) as never,
          search: { requestOpen: () => {} },
          inFlight: false,
          chatMode: 'auto-accept',
          handleModeChange: () => Promise.resolve(),
          autoCapability: { optedIn: false } as never,
          autocomplete: { show: false },
          handleStop: vi.fn(),
          mode: 'claude-chat',
          promptKeysRef: { current: prompt }
        }),
      {
        wrapper: ({ children }) => (
          <PaneAutoFocusContext value={false}>{children}</PaneAutoFocusContext>
        )
      }
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }))
    expect(prompt).not.toHaveBeenCalled()
    field.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }))
    expect(prompt).toHaveBeenCalledOnce()
  })

  it('a key with nothing focused looks the panels up once, not once per panel', () => {
    mountPanels(40, [7])
    ;(document.activeElement as HTMLElement | null)?.blur()
    const spy = vi.spyOn(document, 'querySelectorAll')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }))
    const lookups = spy.mock.calls.filter(([sel]) => String(sel).includes('data-chat-panel'))
    spy.mockRestore()
    expect(lookups.length).toBeLessThanOrEqual(1)
  })

  it('nothing focused: only the one visible panel owns the key', () => {
    const stops = mountPanels(5, [3])
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(stops.map((s) => s.mock.calls.length)).toEqual([0, 0, 0, 1, 0])
  })

  it('nothing focused, two panels visible: neither owns the key', () => {
    const stops = mountPanels(4, [1, 2])
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(stops.every((s) => s.mock.calls.length === 0)).toBe(true)
  })
})

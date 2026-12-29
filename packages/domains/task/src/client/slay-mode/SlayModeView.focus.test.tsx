// @vitest-environment jsdom
// Drive the mounted view, its store, task page claims, key handler and queue transitions.
// Replace the app's panel contents with fields we can mount, disable and focus on cue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createContext, type ReactNode } from 'react'
import {
  DEFAULT_SLAY_MODE_SETTINGS,
  hideSlayModePanel,
  slayModePanelsOnScreen,
  SLAY_MODE_COUNTDOWN_MS,
  type SlayModeSettings
} from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { useShortcutStore } from '@slayzone/ui'
import { getSlayModeState, setSlayModeState } from './slayModeStore'
import { useSlayModePageAction } from './slayModePage'
import type { SlayModePanelContent } from './slayModePanelRegistry'
import type { SlayModeViewProps } from './SlayModeView'

const focusRenderer = vi.fn(async () => {})
const done = vi.fn()
vi.mock('../trpc', () => ({
  useTRPCClient: () => ({ app: { window: { focusRenderer: { mutate: focusRenderer } } } })
}))
vi.mock('@slayzone/transport/client', async (original) => ({
  ...(await original<object>()),
  useClientHostEvent: () => {}
}))
vi.mock('@slayzone/task-terminals', () => ({
  PaneAutoFocusContext: createContext(true),
  ShowLatestContext: createContext('')
}))
vi.mock('../views/viewInjected', () => ({
  ViewTaskPage: ({ taskId }: { taskId: string }) => {
    useSlayModePageAction(
      'done',
      () => {
        done(taskId)
      },
      false
    )
    return (
      <div data-chat-panel>
        <textarea data-testid={`composer-${taskId}`} />
        <div data-testid={`browser-${taskId}`} data-panel-id="browser" />
      </div>
    )
  }
}))
vi.mock('./SlayModeLayout', () => ({
  SlayModeLayout: ({
    content,
    layout
  }: {
    content: SlayModePanelContent
    layout: SlayModeSettings['layout']
  }) => (
    <>
      <div data-panel-id="slay-mode:queue">{content.queue(true)}</div>
      {slayModePanelsOnScreen(layout).includes('task') && (
        <div data-panel-id="slay-mode:task">{content.task(true)}</div>
      )}
      <div data-panel-id="slay-mode:agent">{content.agent(true)}</div>
    </>
  )
}))
vi.mock('./SlayModeAgentPanel', () => ({
  SlayModeAgentPanel: () => (
    <div data-chat-panel>
      <textarea data-testid="agent" />
    </div>
  )
}))
vi.mock('./SlayModeMessageBar', () => ({
  SlayModeMessageBar: () => (
    <div data-testid="slay-mode-message">
      <textarea data-testid="message" />
    </div>
  )
}))
vi.mock('./SlayModeRest', () => ({
  RestMeter: () => null,
  NextEvent: () => null,
  BreakScreen: () => null,
  useBreakOffer: () => ({})
}))
vi.mock('./SlayModeTip', () => ({
  SlayModeTip: ({ children }: { children: ReactNode }) => children
}))
vi.mock('./SlayModeCorner', () => ({ SlayModeCorner: () => null }))
vi.mock('./SlayModeGuide', () => ({ SlayModeGuide: () => null }))
vi.mock('./SlayModeTriage', () => ({ SlayModeTriage: () => null }))
vi.mock('./SlayModeRefine', () => ({
  SlayModeRefine: ({ auto, onExit }: { auto: boolean; onExit: () => void }) => (
    <button type="button" data-testid="refine" data-auto={auto ? '' : undefined} onClick={onExit}>
      refine
    </button>
  )
}))
vi.mock('./SlayModeHistoryPanel', () => ({ SlayModeHistoryPanel: () => null }))
vi.mock('./SlayModeVictory', () => ({ SlayModeVictory: () => <span>All slain</span> }))
const logSlayModeChange = vi.fn()
vi.mock('./slayModeHistory', () => ({
  logSlayModeChange,
  logSlayModeBatch: vi.fn(),
  logSlayModeQueueChange: vi.fn(),
  logSlayModeShow: vi.fn(),
  noteSlayModeSettings: vi.fn(),
  setSlayModeHistoryHost: vi.fn()
}))
vi.mock('./slayModeToast', () => ({
  showSlayModeToast: vi.fn(),
  slayModeActionText: vi.fn(),
  slayModeChangeText: vi.fn(() => '')
}))
const snooze = vi.fn(async (chosen: Task[], until: string) =>
  chosen.map(({ id }) => ({
    kind: 'snooze',
    taskId: id,
    before: { snoozedUntil: null },
    after: { snoozedUntil: until }
  }))
)
vi.mock('./taskWake', () => ({}))
const applyAction = vi.fn(async (chosen: Task[], action: { kind: string }) =>
  chosen.map(({ id }) => ({ kind: action.kind, taskId: id, before: {}, after: {} }))
)
vi.mock('./queueTaskActions', () => ({ applyQueueAction: applyAction, snoozeQueueTasks: snooze }))
vi.mock('../completeOpenSubtasks', () => ({
  confirmTaskCompletion: async (_: unknown, options: { confirm?: () => Promise<boolean> }) => ({
    proceed: (await options.confirm?.()) ?? true,
    afterComplete: async () => null
  }),
  isLinkable: () => false
}))
const { SlayModeView } = await import('./SlayModeView')
const byId = (id: string) => screen.getByTestId(id)
const root = () => byId('slay-mode')
const state = getSlayModeState
const mod = process.platform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
const tasks = ['a', 'b', 'c'].map(
  (id) =>
    ({ id, title: id, agent_id: 'claude-chat', status: 'in_progress', project_id: 'p1' }) as Task
)
const initial = state()

beforeEach(() => {
  vi.useFakeTimers()
  Element.prototype.animate = vi.fn(() => ({
    cancel: vi.fn(),
    finished: new Promise(() => {})
  })) as unknown as typeof Element.prototype.animate
  vi.stubGlobal('CSS', { escape: (id: string) => id })
  setSlayModeState({ ...initial, open: true })
})
afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  setSlayModeState(initial)
  useShortcutStore.setState({ isRecording: false, overrides: {} })
  delete (Element.prototype as Partial<Element>).animate
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function mount(
  settings: Partial<SlayModeSettings> = {},
  ids = 'abc',
  {
    board = tasks,
    triage,
    refine = []
  }: { board?: Task[]; triage?: SlayModeViewProps['triage']; refine?: Task[] } = {}
) {
  const view = (waiting: string, spaceId = 'one') => {
    const queue = board
      .filter((t) => waiting.includes(t.id))
      .map((task) => ({
        task,
        since: null,
        reason: 'finished' as const
      }))
    return (
      <SlayModeView
        board={{ tasks: board, projects: [] }}
        triage={triage}
        data={
          {
            queue,
            rules: DEFAULT_SLAY_MODE_SETTINGS,
            spaceId,
            waitingIn: () => queue.length,
            waiting: queue,
            working: [],
            leftOut: [],
            inbox: [],
            refine,
            closed: () => false,
            mainState: () => undefined
          } as unknown as SlayModeViewProps['data']
        }
        settings={{ ...DEFAULT_SLAY_MODE_SETTINGS, slide: 'off', advance: 'instant', ...settings }}
        update={() => {}}
        rest={{ settings: DEFAULT_SLAY_MODE_SETTINGS.rest } as SlayModeViewProps['rest']}
      />
    )
  }
  // jsdom marks all dispatched keydowns untrusted. Call the installed capture handler
  // with the active element at the time of the press, without refocusing between keys.
  const listeners = vi.spyOn(window, 'addEventListener')
  const { rerender, unmount } = render(view(ids))
  const listener = listeners.mock.calls.findLast(
    ([type, , options]) => type === 'keydown' && typeof options === 'object' && options.capture
  )![1] as (e: KeyboardEvent) => void
  listeners.mockRestore()
  function press(key: string, init: KeyboardEventInit = {}) {
    const preventDefault = vi.fn()
    act(() =>
      listener({
        key,
        target: document.activeElement,
        isTrusted: true,
        metaKey: false,
        altKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault,
        stopPropagation: vi.fn(),
        ...init
      } as unknown as KeyboardEvent)
    )
    return preventDefault.mock.calls.length > 0
  }
  return {
    press,
    unmount,
    unfocus: () => press('Escape', { shiftKey: true }),
    queue: (waiting: string, spaceId?: string) => rerender(view(waiting, spaceId))
  }
}

function tick(ms = 32): void {
  act(() => vi.advanceTimersByTime(ms))
}

function expectControl(id: string | null): void {
  expect(state().currentId).toBe(id)
  expect(state().mode).toBe('control')
  expect(document.activeElement?.closest('[data-slay-mode-page]')).toBeNull()
}

describe('another space', () => {
  it('its queue takes over at once, whatever Move on says', () => {
    const { queue } = mount({ advance: 'manual' }, 'ab')
    expectControl('a')
    queue('c', 'two')
    expectControl('c')
  })

  it('the task shown stays while it waits there too', () => {
    const { queue } = mount({ advance: 'manual' }, 'abc')
    act(() => setSlayModeState({ currentId: 'b' }))
    queue('ab', 'two')
    expect(state().currentId).toBe('b')
  })

  it('nothing waits there: empty, not a victory', () => {
    const { queue } = mount({ advance: 'manual' }, 'ab')
    queue('', 'two')
    expect(state().currentId).toBeNull()
    expect(state().victory).toBeNull()
    expect(state().emptySince).toBeGreaterThan(0)
  })
})

describe('queue selection', () => {
  const toggleRow = (id: string) => fireEvent.click(byId(`slay-mode-queue-row-${id}`), mod)

  it('opens the picker from the Slay Mode menu with the current selection', () => {
    mount()
    toggleRow('b')
    fireEvent.keyDown(byId('slay-mode-menu'), { key: 'Enter' })
    const item = screen.getByRole('menuitem', { name: /Select tasks…/ })
    expect(within(item).getByText('V')).toBeTruthy()
    fireEvent.click(item)
    tick()
    const picker = screen.getByRole('dialog', { name: 'Select queue tasks' })
    expect(document.activeElement).toBe(within(picker).getByRole('checkbox', { name: 'a' }))
    expect(within(picker).getByRole('checkbox', { name: 'b', checked: true })).toBeTruthy()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('disables Select tasks in the Slay Mode menu when the queue is empty', () => {
    mount({}, '')
    fireEvent.keyDown(byId('slay-mode-menu'), { key: 'Enter' })
    const item = screen.getByRole('menuitem', { name: /Select tasks…/ })
    expect(item.getAttribute('aria-disabled')).toBe('true')
  })

  it('the configured completion shortcut targets the draft and cancels if one task leaves', async () => {
    const { press, queue } = mount()
    press('v')
    const picker = screen.getByRole('dialog')
    fireEvent.keyDown(picker, { key: 'a', ctrlKey: true })
    await act(async () => {
      fireEvent.keyDown(picker, { key: 'D', shiftKey: true, ...mod })
    })
    expect(byId('slay-mode-confirm-title').textContent).toBe('Mark 3 tasks done?')
    await act(async () => queue('ac'))
    expect(screen.queryByTestId('slay-mode-confirm-title')).toBeNull()
    expect(applyAction).not.toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })

  it('A (Back to Todo) confirms the selected group from the ordinary queue', async () => {
    const { press } = mount()
    toggleRow('b')
    toggleRow('c')
    press('a')
    expect(byId('slay-mode-confirm-title').textContent).toBe('Move 2 tasks back to Todo?')
    await act(async () => {
      fireEvent.click(byId('slay-mode-confirm-ok'))
    })
    expect(applyAction).toHaveBeenCalledWith(
      [tasks[1], tasks[2]],
      { kind: 'back-to-todo' },
      expect.anything()
    )
  })

  it('Select commits checked rows, Cancel and Escape discard only the draft', () => {
    const { press } = mount()
    toggleRow('a')
    for (const exit of ['Cancel', 'Escape', 'Select']) {
      press('v')
      const dialog = screen.getByRole('dialog')
      expect(within(dialog).queryByRole('button', { name: /Snooze|Not now/ })).toBeNull()
      fireEvent.click(within(dialog).getByRole('checkbox', { name: 'b' }))
      if (exit === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' })
      else fireEvent.click(within(dialog).getByRole('button', { name: exit }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(byId('slay-mode-queue-row-a').getAttribute('aria-pressed')).toBe('true')
      expect(byId('slay-mode-queue-row-b').getAttribute('aria-pressed')).toBe(
        String(exit === 'Select')
      )
    }
    expect(snooze).not.toHaveBeenCalled()
    expectControl('a')
  })

  it('filters the picker, preserves hidden selections and leaves typing to search', () => {
    const { press } = mount()
    press('v')
    const dialog = screen.getByRole('dialog')
    const picker = within(dialog)
    fireEvent.click(picker.getByRole('checkbox', { name: 'a' }))
    fireEvent.keyDown(dialog, { key: '/' })
    const search = picker.getByRole('searchbox')
    expect(document.activeElement).toBe(search)
    for (const key of ['h', 'n', 'd', 'b', 'a', ' ', 'j', 'k'])
      expect(fireEvent.keyDown(search, { key })).toBe(true)
    fireEvent.change(search, { target: { value: 'no matches' } })
    expect(picker.getByText(/No matching tasks/)).toBeTruthy()
    fireEvent.change(search, { target: { value: 'B' } })
    expect(picker.getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    const b = picker.getByRole('checkbox', { name: 'b' })
    expect(document.activeElement).toBe(b)
    fireEvent.keyDown(b, { key: 'a', ctrlKey: true })
    expect(picker.getByText(/2 selected/)).toBeTruthy()
    fireEvent.keyDown(b, { key: 'Enter' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(byId('slay-mode-queue-row-b').getAttribute('aria-pressed')).toBe('true')
    expect(byId('slay-mode-queue-row-c').getAttribute('aria-pressed')).toBe('false')
  })

  it('Block from the picker applies the same reason to checked tasks only', async () => {
    const { press } = mount()
    press('v')
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'b' }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'c' }))
    fireEvent.keyDown(dialog, { key: 'b' })
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Review' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Set blocked' }))
    })
    expect(applyAction).toHaveBeenCalledWith(
      [tasks[1], tasks[2]],
      { kind: 'block', comment: 'Review' },
      expect.anything()
    )
    expectControl('a')
  })

  it('D asks about the checked tasks and applies Done through the completion flow', async () => {
    const { press } = mount()
    press('v')
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'b' }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'c' }))
    await act(async () => {
      fireEvent.keyDown(dialog, { key: 'd' })
    })
    expect(byId('slay-mode-confirm-title').textContent).toContain('2 tasks')
    expect(applyAction).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(byId('slay-mode-confirm-ok'))
    })
    expect(applyAction).toHaveBeenCalledWith(
      [tasks[1], tasks[2]],
      { kind: 'done' },
      expect.anything()
    )
    expect(done).not.toHaveBeenCalled()
  })

  it('P opens a shared priority picker and updates only the selected tasks', async () => {
    const { press } = mount()
    toggleRow('b')
    toggleRow('c')
    press('p')
    const input = within(byId('slay-mode-field-priority')).getByRole('textbox')
    await act(async () => {
      fireEvent.keyDown(input, { key: '2' })
    })
    expect(applyAction).toHaveBeenCalledWith(
      [tasks[1], tasks[2]],
      expect.objectContaining({ kind: 'edit', field: 'priority', value: 2 }),
      expect.anything()
    )
  })

  it('uses row highlights in the queue and checkboxes only in the picker', () => {
    const { press } = mount()
    const row = byId('slay-mode-queue-row-b')
    expect(screen.queryByRole('checkbox')).toBeNull()
    toggleRow('b')
    expect(row.getAttribute('aria-pressed')).toBe('true')
    expectControl('a')
    press('v')
    const picker = screen.getByRole('dialog')
    const boxes = within(picker).getAllByRole('checkbox')
    expect(boxes).toHaveLength(3)
    expect((boxes[1] as HTMLInputElement).checked).toBe(true)
    fireEvent.keyDown(picker, { key: 'Escape' })
    fireEvent.click(row)
    expect(row.getAttribute('aria-pressed')).toBe('false')
    expectControl('b')
  })

  it('Shift-click selects a range and right-click opens one snooze dialog for the group', async () => {
    mount()
    fireEvent.click(byId('slay-mode-queue-row-a'), { metaKey: true })
    fireEvent.click(byId('slay-mode-queue-row-c'), { shiftKey: true })
    expect(screen.getByText('3 selected')).toBeTruthy()
    fireEvent.contextMenu(byId('slay-mode-queue-row-b'))
    fireEvent.click(screen.getByText('Snooze 3 tasks…'))
    tick()
    expect(document.activeElement).toBe(byId('snooze-input'))
    await act(async () => {
      fireEvent.click(byId('snooze-option-1h'))
    })
    expect(snooze).toHaveBeenCalledWith(tasks, expect.any(String))
    expectControl('a')
  })

  it('keeps only failed tasks selected for retry, without touching an unsuccessful current task', async () => {
    const { press } = mount()
    toggleRow('a')
    toggleRow('b')
    snooze.mockImplementationOnce(async (_, until) => [
      {
        taskId: 'b',
        kind: 'snooze',
        before: { snoozedUntil: null },
        after: { snoozedUntil: until }
      }
    ])
    press('h')
    await act(async () => {
      fireEvent.click(byId('snooze-option-1h'))
    })
    expect(screen.getByText('1 selected')).toBeTruthy()
    expect(state().touchedId).toBeNull()
    press('h')
    await act(async () => {
      fireEvent.click(byId('snooze-option-1h'))
    })
    expect(snooze).toHaveBeenLastCalledWith([tasks[0]], expect.any(String))
  })

  it('V opens the ordered queue, arrows move and Space toggles without picking a task', async () => {
    const { press } = mount()
    expect(press('v')).toBe(true)
    const picker = screen.getByRole('dialog')
    const [a, b, c] = within(picker).getAllByRole('checkbox')
    expect(document.activeElement).toBe(a)
    const key = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
    key('ArrowDown')
    expect(document.activeElement).toBe(b)
    key(' ')
    key('ArrowDown')
    key(' ')
    key('ArrowUp')
    key(' ')
    expect((b as HTMLInputElement).checked).toBe(false)
    expect((c as HTMLInputElement).checked).toBe(true)
    key(' ')
    expectControl('a')
    key('h')
    expect(screen.getByText('2 tasks')).toBeTruthy()
    tick()
    expect(document.activeElement).toBe(byId('snooze-input'))
    fireEvent.change(byId('snooze-input'), { target: { value: 'in 20 min' } })
    await act(async () => {
      key('Enter')
    })
    expect(snooze).toHaveBeenCalledWith([tasks[1], tasks[2]], expect.any(String))
    expect(state().touchedId).toBeNull()
    expect(screen.queryByText(/2 selected/)).toBeNull()
  })

  it('keeps selection on cancel, drops tasks that left and never adds new arrivals', async () => {
    const { press, queue } = mount({}, 'ab')
    press('v')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'a', ctrlKey: true })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'h' })
    fireEvent.keyDown(byId('snooze-input'), { key: 'Escape' })
    expect(snooze).not.toHaveBeenCalled()
    queue('ac')
    queue('abc')
    expect(press('h')).toBe(true)
    await act(async () => {
      fireEvent.click(byId('snooze-option-1h'))
    })
    expect(snooze).toHaveBeenCalledWith([tasks[0]], expect.any(String))
    expect(state().touchedId).toBe('a')
  })

  it('N sets selected tasks aside in queue order and skips to the next unselected task', () => {
    const { press } = mount()
    press('v')
    const picker = screen.getByRole('dialog')
    const [a, b] = within(picker).getAllByRole('checkbox')
    fireEvent.click(b)
    fireEvent.click(a)
    fireEvent.keyDown(picker, { key: 'n' })
    expect(state().notNow).toEqual(['a', 'b'])
    expectControl('c')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('right-click outside a selection snoozes only the clicked row', async () => {
    mount()
    toggleRow('a')
    toggleRow('b')
    fireEvent.contextMenu(byId('slay-mode-queue-row-c'))
    fireEvent.click(screen.getByText('Snooze…'))
    expect(within(screen.getByRole('dialog')).getByText('c')).toBeTruthy()
    await act(async () => {
      fireEvent.click(byId('snooze-option-1h'))
    })
    expect(snooze).toHaveBeenCalledWith([tasks[2]], expect.any(String))
  })

  it('N from the queue leaves the open task in place if it was not selected', () => {
    const { press } = mount()
    toggleRow('b')
    toggleRow('c')
    press('n')
    expect(state().notNow).toEqual(['b', 'c'])
    expectControl('a')
    press('n')
    expect(state().notNow).toEqual(['b', 'c', 'a'])
    expectControl('b')
  })

  it('canceling group Done protects the shown task until Esc clears selection', async () => {
    const { press } = mount()
    toggleRow('b')
    await act(async () => {
      press('d')
    })
    expect(done).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(byId('slay-mode-confirm-cancel'))
    })
    press('Escape')
    expect(state().open).toBe(true)
    press('d')
    expect(done).toHaveBeenCalledWith('a')
  })
})

describe('moving on without refocusing between shortcuts', () => {
  it.each(['instant', 'countdown'] as const)(
    'reply → %s advance → J → K → Done applies only to the new task',
    (advance) => {
      const { press, queue } = mount({ advance })
      press('Enter')
      const old = byId('composer-a')
      expect(document.activeElement).toBe(old)
      fireEvent.keyDown(old, { key: 'Enter' })
      queue('bc')
      if (advance === 'countdown') {
        expect(document.activeElement).toBe(old)
        tick(SLAY_MODE_COUNTDOWN_MS)
      }
      expectControl('b')
      expect(document.activeElement).toBe(root())
      expect(press('j')).toBe(true)
      expectControl('c')
      press('k')
      press('d')
      expect(done.mock.calls).toEqual([['b']])
    }
  )

  it('the last reply returns focus to Slay Mode on the empty queue', () => {
    const { press, queue } = mount({}, 'a')
    press('Enter')
    fireEvent.keyDown(byId('composer-a'), { key: 'Enter' })
    queue('')
    tick()
    expectControl(null)
    expect(document.activeElement).toBe(root())
    expect(press('s')).toBe(true)
  })

  it('an old browser focus relay cannot put the next task back in task mode', () => {
    const { press } = mount()
    const old = byId('browser-a')
    press('j')
    expect(old.closest('[inert]')).toBeTruthy()
    fireEvent.focusIn(old)
    expectControl('b')
    press('j')
    expectControl('c')
  })

  it('advancing with the browser holding the keys reclaims the renderer', () => {
    const { queue } = mount()
    fireEvent.focusIn(byId('browser-a'))
    expect(state().mode).toBe('task')
    act(() => setSlayModeState({ touchedId: 'a' }))
    queue('bc')
    expectControl('b')
    expect(focusRenderer).toHaveBeenCalledTimes(1)
  })

  it('a stale key target inside an inert covered tab cannot block J', () => {
    const { press } = mount()
    const old = document.createElement('textarea')
    document.body.append(old)
    old.focus()
    old.setAttribute('inert', '')
    expect(press('j')).toBe(true)
    expectControl('b')
    expect(document.activeElement).toBe(root())
  })

  it('the empty queue is not a task to enter by clicking its background', async () => {
    const { press } = mount({}, '')
    await act(async () => {
      fireEvent.pointerDown(byId('slay-mode-task'))
    })
    expectControl(null)
    expect(press('s')).toBe(true)
  })
})

describe('taking and releasing focus', () => {
  it('Enter without a focusable task does not strand steering keys', () => {
    const { press } = mount()
    byId('composer-a').setAttribute('disabled', '')
    press('Enter')
    expectControl('a')
    press('j')
    expectControl('b')
  })

  it('leaves Mod+O alone in both modes and opens the message window with M', () => {
    const { press, unfocus } = mount()
    expect(press('o', mod)).toBe(false)
    expect(screen.queryByTestId('message')).toBeNull()
    press('Enter')
    expect(press('o', mod)).toBe(false)
    expect(screen.queryByTestId('message')).toBeNull()
    expect(document.activeElement).toBe(byId('composer-a'))
    unfocus()
    press('m')
    tick()
    expect(document.activeElement).toBe(byId('message'))
  })

  it('Shift+Esc releases the Agent composer after a custom message shortcut in a task', () => {
    useShortcutStore.setState({ overrides: { 'slay-mode-message': 'mod+alt+o' } })
    const { press, unfocus } = mount({ agentTaskId: 'c' })
    press('Enter')
    press('o', { ...mod, altKey: true })
    expect(document.activeElement).toBe(byId('agent'))
    expect(press('j')).toBe(false)
    unfocus()
    expect(document.activeElement).toBe(root())
    press('j')
    expectControl('b')
  })

  it('after tabbing from the task to a header control, steering keys belong to Slay Mode', () => {
    const { press } = mount()
    press('Enter')
    byId('slay-mode-menu').focus()
    expect(press('j')).toBe(true)
    expectControl('b')
  })

  it('a focused start after Shift+Esc and J still focuses the new task', () => {
    const { press, unfocus } = mount({ taskFocus: 'focused' })
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
    unfocus()
    expect(document.activeElement).toBe(root())
    press('j')
    tick()
    expect(document.activeElement).toBe(byId('composer-b'))
  })

  it('a hover card cannot strand focused start in task mode without focus', () => {
    const { press } = mount({ taskFocus: 'focused' })
    root().insertAdjacentHTML(
      'beforeend',
      '<div data-radix-popper-content-wrapper><div role="dialog" data-state="open"></div></div>'
    )
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(press('j')).toBe(false)
  })

  it('a dialog interrupting focused start keeps focus and leaves steering usable on close', () => {
    const { press } = mount({ taskFocus: 'focused' })
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.dataset.state = 'open'
    dialog.tabIndex = -1
    document.body.append(dialog)
    dialog.focus()
    tick()
    expect(document.activeElement).toBe(dialog)
    dialog.remove()
    expect(press('j')).toBe(true)
    expect(state().currentId).toBe('b')
  })

  it('a late focused start cannot steal an edit in another panel', () => {
    mount({ taskFocus: 'focused' })
    byId('agent').focus()
    tick()
    expect(document.activeElement).toBe(byId('agent'))
    expectControl('a')
  })

  it('Enter, navigation and Shift+Esc beat a delayed message composer', () => {
    const { press, unfocus } = mount()
    press('m')
    press(']', mod)
    press('Enter')
    expect(document.activeElement).toBe(byId('composer-b'))
    unfocus()
    tick()
    expect(document.activeElement).toBe(root())
    press('j')
    expectControl('c')
  })

  it('no pending focus from an unmounted session can reset the next session', () => {
    const first = mount({ taskFocus: 'focused' })
    byId('composer-a').setAttribute('disabled', '')
    tick(1500)
    first.unmount()
    mount({ taskFocus: 'focused' })
    byId('composer-a').setAttribute('disabled', '')
    tick(800)
    byId('composer-a').removeAttribute('disabled')
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(state().mode).toBe('task')
  })
})

describe('ownership boundaries', () => {
  it.each(['j', 'k', 'a', 'd', 's', 'q', 'v', 'h', 'n', '?', 'Escape', 'Enter'])(
    'while typing the task owns %s',
    (key) => {
      const { press } = mount()
      press('Enter')
      expect(press(key)).toBe(false)
      expect(document.activeElement).toBe(byId('composer-a'))
      expect(state().currentId).toBe('a')
      expect(done).not.toHaveBeenCalled()
    }
  )

  it('the Agent panel keeps an edit across auto-advance until Shift+Esc', () => {
    const { queue, press, unfocus } = mount({ agentTaskId: 'c', taskFocus: 'focused' })
    tick()
    act(() => setSlayModeState({ touchedId: 'a' }))
    byId('agent').focus()
    queue('bc')
    tick()
    expect(document.activeElement).toBe(byId('agent'))
    expect(press('j')).toBe(false)
    unfocus()
    press('j')
    expect(state().currentId).toBe('c')
  })

  it('a delayed composer takes focus if the task still owns the request', () => {
    mount({ taskFocus: 'focused' })
    byId('composer-a').setAttribute('disabled', '')
    tick(200)
    byId('composer-a').removeAttribute('disabled')
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(state().mode).toBe('task')
  })

  it('Shift+Esc cancels a late focused start', () => {
    const { unfocus, press } = mount({ taskFocus: 'focused' })
    unfocus()
    tick()
    expectControl('a')
    press('j')
    expect(state().currentId).toBe('b')
  })

  it('a message opened from the task returns to that composer on Escape', () => {
    useShortcutStore.setState({ overrides: { 'slay-mode-message': 'mod+alt+o' } })
    const { press } = mount()
    press('Enter')
    press('o', { ...mod, altKey: true })
    tick()
    expect(document.activeElement).toBe(byId('message'))
    press('Escape')
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(state().mode).toBe('task')
  })

  it('a delayed message cannot steal a later click in the task', async () => {
    const { press } = mount()
    press('m')
    await act(async () => {
      fireEvent.pointerDown(byId('composer-a'))
    })
    byId('composer-a').focus()
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
  })

  it('control shortcuts work when focus strays into the task without a press', () => {
    const { press } = mount()
    byId('composer-a').focus()
    expect(press('Backspace')).toBe(true)
    expect(press('j')).toBe(true)
    expectControl('b')
  })

  it('a synthetic key, modified J and shortcut recording cannot move the queue', () => {
    const { press } = mount()
    fireEvent.keyDown(root(), { key: 'j' })
    expect(press('j', { altKey: true })).toBe(false)
    useShortcutStore.getState().setRecording(true)
    expect(press('j')).toBe(false)
    expectControl('a')
    useShortcutStore.getState().setRecording(false)
    press('j')
    expectControl('b')
  })

  it('a focused dialog protects both plain and modified keys', () => {
    const { press } = mount()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.dataset.state = 'open'
    dialog.tabIndex = -1
    document.body.append(dialog)
    dialog.focus()
    expect(press('j')).toBe(false)
    expect(press(']', mod)).toBe(false)
    expectControl('a')
    dialog.remove()
    press('j')
    expectControl('b')
  })

  it.each(['vertical', 'horizontal'] as const)(
    'rapid navigation during a %s slide leaves just the new page interactive',
    (slide) => {
      const { press } = mount({ slide })
      press('Enter')
      press(']', mod)
      expectControl('b')
      expect(byId('composer-a').closest('[inert]')).toBeTruthy()
      press('k')
      press('j')
      press('Enter')
      expect(state().mode).toBe('task')
      expect(document.activeElement).toBe(byId('composer-b'))
      expect(byId('composer-b').closest('[inert]')).toBeNull()
    }
  )
})

describe('changes while focus is settling', () => {
  it('Enter before the shown chat mounts still reaches its composer', () => {
    const { press } = mount()
    const field = byId('composer-a')
    const panel = field.parentElement!
    field.remove()
    press('Enter')
    tick(150)
    panel.append(field)
    tick()
    expect(document.activeElement).toBe(field)
    expect(state().mode).toBe('task')
  })

  it('a composer taking focus between Enter and the next frame keeps its typing keys', () => {
    const { press } = mount()
    const field = byId('composer-a') as HTMLTextAreaElement
    field.disabled = true
    press('Enter')
    field.disabled = false
    field.focus()
    tick()
    expect(press('d')).toBe(false)
    expect(done).not.toHaveBeenCalled()
    expect(state().mode).toBe('task')
  })

  it('a change of task cancels a premature Enter', () => {
    const { press } = mount()
    const field = byId('composer-a')
    const panel = field.parentElement!
    field.remove()
    press('Enter')
    press(']', mod)
    panel.append(field)
    tick()
    expectControl('b')
    press('j')
    expectControl('c')
  })

  it('a task that never mounts a field eventually yields the keys', () => {
    const { press } = mount({ taskFocus: 'focused' })
    byId('composer-a').setAttribute('disabled', '')
    tick(2500)
    expectControl('a')
    press('j')
    expect(state().currentId).toBe('b')
  })

  it('a queue pick from a focused chat moves to the picked chat only', async () => {
    mount({ taskFocus: 'focused' })
    tick()
    const row = byId('slay-mode-queue-row-b')
    await act(async () => {
      fireEvent.pointerDown(row)
    })
    row.focus()
    fireEvent.click(row)
    tick()
    expect(document.activeElement).toBe(byId('composer-b'))
    expect(state().mode).toBe('task')
  })

  it('Shift+Esc clears stray task focus even in control mode', () => {
    const { unfocus, press } = mount()
    byId('composer-a').focus()
    unfocus()
    expect(document.activeElement).toBe(root())
    press('j')
    expectControl('b')
  })

  it('a browser handoff completing late cannot pull focus out of the next composer', async () => {
    let finish!: () => void
    focusRenderer.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const { press } = mount()
    fireEvent.focusIn(byId('browser-a'))
    fireEvent.keyDown(document, { key: 'Escape', shiftKey: true })
    expect(focusRenderer).toHaveBeenCalledOnce()
    press('j')
    press('Enter')
    await act(async () => finish())
    expect(document.activeElement).toBe(byId('composer-b'))
  })

  it('switching apps and back preserves an intentional task edit', () => {
    const { press } = mount()
    press('Enter')
    fireEvent.blur(window)
    tick()
    fireEvent.focus(window)
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(press('j')).toBe(false)
  })

  it('focus coming back to Slay Mode itself releases stale task mode', () => {
    const { press } = mount()
    press('Enter')
    root().focus()
    expect(press('j')).toBe(true)
    expectControl('b')
  })
})

describe('queue and layout boundaries', () => {
  it('a hidden task panel cannot reserve keys on a focused start or a move', () => {
    const { press } = mount({
      taskFocus: 'focused',
      layout: hideSlayModePanel(DEFAULT_SLAY_MODE_SETTINGS.layout, 'task')
    })
    expectControl('a')
    press('Enter')
    press('j')
    expectControl('b')
    press('k')
    expectControl('a')
  })

  it('previous on the first task does not cancel its pending focused start', () => {
    const { press } = mount({ taskFocus: 'focused' })
    press('[', mod)
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(state().mode).toBe('task')
  })

  it('a new shortcut cancels an Enter waiting for the composer', () => {
    const { press } = mount()
    const field = byId('composer-a')
    field.setAttribute('disabled', '')
    press('Enter')
    press('s')
    field.removeAttribute('disabled')
    tick()
    expectControl('a')
  })

  it('a rapid A → B → A starts a fresh focus timeout on the second visit', () => {
    const { press } = mount({ taskFocus: 'focused' })
    byId('composer-a').setAttribute('disabled', '')
    tick(1500)
    press(']', mod)
    press('[', mod)
    tick(800)
    byId('composer-a').removeAttribute('disabled')
    tick()
    expect(document.activeElement).toBe(byId('composer-a'))
    expect(state().mode).toBe('task')
  })
})

describe('other keyboard owners', () => {
  it('opening over a native browser view reclaims the renderer even without a focus relay', () => {
    // DOM focus alone cannot move the OS keyboard out of another WebContents.
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    mount()
    expect(document.activeElement).toBe(root())
    expect(focusRenderer).toHaveBeenCalledOnce()
  })

  it('normal DOM navigation does not request OS focus', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const { press } = mount()
    press('j')
    press('k')
    expect(focusRenderer).not.toHaveBeenCalled()
  })

  it.each(['data-question-composer', 'data-prompt-dock'])(
    'a focused Agent prompt (%s) keeps Escape until Shift+Esc',
    (attr) => {
      const { press, unfocus } = mount({ agentTaskId: 'c' })
      const prompt = document.createElement('section')
      prompt.setAttribute(attr, '')
      prompt.tabIndex = -1
      byId('agent').before(prompt)
      press('m')
      expect(document.activeElement).toBe(prompt)
      expect(press('Escape')).toBe(false)
      expect(press('j')).toBe(false)
      unfocus()
      expect(document.activeElement).toBe(root())
      press('j')
      expectControl('b')
    }
  )
})

describe('a task in triage in the queue', () => {
  const inTriage = tasks.map((t) => (t.id === 'a' ? { ...t, status: 'inbox' } : t))
  const actions = () => ({
    triage: vi.fn(async (task: Task, request: { action: string; status?: string }) => ({
      ...task,
      status: request.status ?? 'backlog'
    })),
    undo: vi.fn(async () => undefined)
  })

  it('its header asks where it goes; 2 accepts it to Todo, quietly, into the history', async () => {
    const triage = actions()
    const { press } = mount({}, 'abc', { board: inTriage, triage })
    expectControl('a')
    expect(byId('slay-mode-triage-task-actions')).toBeTruthy()
    expect(screen.queryByTestId('slay-mode-task-actions')).toBeNull()
    expect(press('2')).toBe(true)
    await act(async () => {})
    expect(triage.triage).toHaveBeenCalledWith(
      inTriage[0],
      { action: 'accept', status: 'todo' },
      { quiet: true }
    )
    expect(logSlayModeChange).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'triage',
        taskId: 'a',
        payload: { action: 'accept', to: 'Todo' }
      }),
      'a',
      undefined
    )
    // D on a task in triage declines (asks why first): never Done.
    press('d')
    expect(done).not.toHaveBeenCalled()
  })

  it('a placed task keeps its own actions; 1 does nothing there', () => {
    const triage = actions()
    const { press } = mount({}, 'abc', { board: inTriage, triage })
    press('j')
    expectControl('b')
    expect(byId('slay-mode-task-actions')).toBeTruthy()
    expect(press('1')).toBe(false)
    expect(triage.triage).not.toHaveBeenCalled()
  })
})

describe('Refine mode', () => {
  const todo = [{ ...tasks[0], id: 'r1', status: 'todo' } as Task]

  it('F opens it; it takes the keys; leaving it goes back to the queue', () => {
    const { press } = mount({}, 'abc', { refine: todo })
    expect(press('f')).toBe(true)
    expect(state().refining).toBe('key')
    expect(byId('refine').hasAttribute('data-auto')).toBe(false)
    // Slay Mode's keys stand aside: J is Refine's.
    expect(press('j')).toBe(false)
    expectControl('a')
    fireEvent.click(byId('refine'))
    expect(state().refining).toBeNull()
  })

  it('every task running or slain: opens by itself after a beat; closes as one waits again', () => {
    const { queue } = mount({}, 'a', { refine: todo })
    act(() => setSlayModeState({ touchedId: 'a' }))
    queue('')
    tick()
    expect(state().refining).toBeNull()
    tick(5000)
    expect(state().refining).toBe('auto')
    expect(byId('refine').hasAttribute('data-auto')).toBe(true)
    queue('b')
    tick()
    expect(state().refining).toBeNull()
  })

  it('left on an empty queue: not again until it fills and empties anew', () => {
    const { queue } = mount({}, 'a', { refine: todo })
    act(() => setSlayModeState({ touchedId: 'a' }))
    queue('')
    tick(5000)
    fireEvent.click(byId('refine'))
    tick(10_000)
    expect(state().refining).toBeNull()
  })

  it('a task shown, though none waits: never opens over it', () => {
    const { queue } = mount({}, 'a', { refine: todo })
    act(() => setSlayModeState({ touchedId: 'a' }))
    queue('')
    tick()
    expect(state().currentId).toBeNull()
    // Picked: one Slay Mode doesn't take (hidden from it, say).
    act(() => setSlayModeState({ showRequest: 'b' }))
    tick(10_000)
    expect(state().currentId).toBe('b')
    expect(state().refining).toBeNull()
  })

  it.each(['key', 'auto'] as const)('a task asked to show closes it (opened by %s)', (by) => {
    const { queue } = mount({}, 'a', { refine: todo })
    act(() => setSlayModeState({ touchedId: 'a' }))
    queue('')
    tick()
    act(() => setSlayModeState({ refining: by }))
    act(() => setSlayModeState({ showRequest: 'b' }))
    tick()
    expect(state().currentId).toBe('b')
    expect(state().refining).toBeNull()
  })

  it('nothing to refine: never opens by itself', () => {
    const { queue } = mount({}, 'a')
    act(() => setSlayModeState({ touchedId: 'a' }))
    queue('')
    tick(10_000)
    expect(state().refining).toBeNull()
  })
})

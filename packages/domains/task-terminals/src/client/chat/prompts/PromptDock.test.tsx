// @vitest-environment jsdom
/**
 * The prompt dock answers the agent's pending prompts — permission requests,
 * plan approval, Codex questions — with the TUI's rows, keys and wording
 * (AskUserQuestion is answered in the composer: ChatComposer.test.tsx). What
 * it sends is asserted as the `respondPermission` call (request id, wire
 * decision, picked row).
 */
import type React from 'react'
import { useContext, useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ChatPrompt, TimelineItem } from '@slayzone/terminal/client'
import type { PermissionRequestEvent } from '@slayzone/terminal-contracts'

vi.mock('@slayzone/markdown/client', () => ({
  GhMarkdown: ({ children }: { children?: React.ReactNode }) => <>{children}</>
}))
const toast = vi.fn()
vi.mock('@slayzone/ui', async (orig) => ({
  ...(await orig<typeof import('@slayzone/ui')>()),
  toast: (...args: unknown[]) => toast(...args)
}))

import { ChatViewContext, type ChatViewState } from '../ChatViewContext'
import { PaneAutoFocusContext } from '../../pane-auto-focus'
import { PromptDock, type PromptKeyHandler } from './PromptDock'
import { feedbackDenial, REJECT_MESSAGE } from './prompt-options'

afterEach(() => {
  cleanup()
  toast.mockReset()
})

function prompt(
  request: Partial<PermissionRequestEvent> & { toolName: string },
  over: Partial<ChatPrompt> = {}
): ChatPrompt {
  const req: PermissionRequestEvent = {
    kind: 'permission-request',
    requestId: over.requestId ?? 'r1',
    toolUseId: over.toolUseId ?? 'tu1',
    input: {},
    ...request
  }
  return {
    requestId: req.requestId,
    toolUseId: req.toolUseId,
    toolName: req.toolName,
    input: req.input,
    request: req,
    status: 'pending',
    decision: null,
    optionId: null,
    ...over
  }
}

const BASH = prompt({
  toolName: 'Bash',
  input: { command: 'npm run build', description: 'Build the project' },
  description: 'Build the project',
  permissionSuggestions: [
    {
      type: 'addRules',
      rules: [{ toolName: 'Bash', ruleContent: 'npm run build' }],
      behavior: 'allow',
      destination: 'localSettings'
    }
  ]
})

let keys: { current: PromptKeyHandler | null } = { current: null }

function Dock({
  overrides,
  autoFocus = false
}: {
  overrides: Partial<ChatViewState>
  autoFocus?: boolean
}) {
  const base = useContext(ChatViewContext)
  const keysRef = useRef<PromptKeyHandler | null>(null)
  keys = keysRef
  return (
    <ChatViewContext.Provider
      value={{
        ...base,
        promptCards: true,
        autoModeAvailable: false,
        cwd: '/repo',
        submittingPrompts: new Set(),
        ...overrides
      }}
    >
      <PromptDock keysRef={keysRef} autoFocus={autoFocus} />
      <textarea aria-label="composer" />
    </ChatViewContext.Provider>
  )
}

function setup(prompts: ChatPrompt[], overrides: Partial<ChatViewState> = {}) {
  const respondPermission = vi.fn(async () => true)
  const sendMessage = vi.fn()
  render(<Dock overrides={{ prompts, respondPermission, sendMessage, ...overrides }} />)
  return { respondPermission, sendMessage }
}

/** A key the panel routes to the dock (focus outside text fields). */
function press(key: string, init: KeyboardEventInit = {}): boolean {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  let handled = false
  act(() => {
    handled = keys.current?.(e) ?? false
  })
  return handled
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('permission card', () => {
  it('shows the TUI card for a Bash command and answers "Yes"', async () => {
    const { respondPermission } = setup([BASH])
    expect(screen.getByText('Bash command')).toBeTruthy()
    expect(screen.getByText('npm run build')).toBeTruthy()
    expect(screen.getByText('Do you want to proceed?')).toBeTruthy()
    await act(async () => fireEvent.click(button(/^Yes$/)))
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: { behavior: 'allow' },
      optionId: 'yes'
    })
  })

  it('number keys pick a row; Enter confirms the selected one', () => {
    const { respondPermission } = setup([BASH])
    expect(press('2')).toBe(true)
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: { behavior: 'allow', updatedPermissions: BASH.request.permissionSuggestions },
      optionId: 'yes-rules'
    })
    respondPermission.mockClear()
    // Rows: Yes / don't ask again / No — from row 2, one ↓ reaches No.
    press('ArrowDown')
    press('Enter')
    expect(respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        optionId: 'no',
        decision: { behavior: 'deny', message: REJECT_MESSAGE, interrupt: true }
      })
    )
  })

  it('keeps No selected when Bypass removes a row from an open prompt', () => {
    const respondPermission = vi.fn(async () => true)
    const overrides = { prompts: [BASH], respondPermission, autoModeAvailable: true }
    const { rerender } = render(<Dock overrides={{ ...overrides, permissionMode: 'ask' }} />)
    press('ArrowUp')
    expect(button('No').getAttribute('aria-current')).toBe('true')
    rerender(<Dock overrides={{ ...overrides, permissionMode: 'bypass' }} />)
    expect(button('No').getAttribute('aria-current')).toBe('true')
    press('Enter')
    expect(respondPermission).toHaveBeenCalledWith(expect.objectContaining({ optionId: 'no' }))
  })

  it('returns to the card default when the selected mode row disappears', () => {
    const respondPermission = vi.fn(async () => true)
    const overrides = { prompts: [BASH], respondPermission, autoModeAvailable: true }
    const { rerender } = render(<Dock overrides={{ ...overrides, permissionMode: 'ask' }} />)
    press('ArrowUp')
    press('ArrowUp')
    expect(button(/switch to auto mode/).getAttribute('aria-current')).toBe('true')
    rerender(<Dock overrides={{ ...overrides, permissionMode: 'bypass' }} />)
    expect(button('Yes').getAttribute('aria-current')).toBe('true')
    expect(respondPermission).not.toHaveBeenCalled()
  })

  it('Esc answers No (the turn stops)', () => {
    const { respondPermission } = setup([BASH])
    expect(press('Escape')).toBe(true)
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: { behavior: 'deny', message: REJECT_MESSAGE, interrupt: true },
      optionId: 'no'
    })
  })

  it('Tab opens "tell Claude what to do differently"; Enter sends it, the turn continues', async () => {
    const { respondPermission } = setup([BASH])
    press('Tab')
    const field = screen.getByRole('textbox', { name: /tell Claude what to do differently/i })
    fireEvent.change(field, { target: { value: 'use pnpm' } })
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }))
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: feedbackDenial('use pnpm'),
      optionId: 'no-feedback'
    })
  })

  it('keys typed in the composer are left alone', () => {
    const { respondPermission } = setup([BASH])
    const composer = screen.getByRole('textbox', { name: 'composer' })
    composer.focus()
    expect(press('1')).toBe(false)
    expect(respondPermission).not.toHaveBeenCalled()
  })

  it('Shift+Tab on an Edit picks "switch to accept edits"', () => {
    const edit = prompt({
      toolName: 'Edit',
      input: { file_path: '/repo/f1.txt', old_string: 'color = red', new_string: 'color = blue' },
      description: 'f1.txt',
      permissionSuggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
    })
    const { respondPermission } = setup([edit])
    expect(screen.getByText('color = red')).toBeTruthy()
    expect(screen.getByText('color = blue')).toBeTruthy()
    press('Tab', { shiftKey: true })
    expect(respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({ optionId: 'yes-mode-acceptEdits' })
    )
  })

  it('the oldest pending prompt is shown first, with a count', () => {
    setup([
      BASH,
      prompt({ toolName: 'Bash', input: { command: 'ls' } }, { requestId: 'r2', toolUseId: 'tu2' })
    ])
    expect(screen.getByText('1 of 2')).toBeTruthy()
    expect(screen.getByText('npm run build')).toBeTruthy()
  })

  it('while the answer is on its way, the rows are disabled', () => {
    setup([BASH], { submittingPrompts: new Set(['r1']) })
    expect(button(/^Yes$/).disabled).toBe(true)
    expect(press('1')).toBe(true)
  })

  it('a refused answer (no longer pending) is reported', async () => {
    setup([BASH], { respondPermission: vi.fn(async () => false) })
    await act(async () => fireEvent.click(button(/^Yes$/)))
    expect(toast).toHaveBeenCalledWith(
      'This request is no longer active — Claude stopped waiting for it.'
    )
  })

  it('nothing for providers without prompt cards (Codex), or with nothing pending', () => {
    const { container } = render(<Dock overrides={{ prompts: [BASH], promptCards: false }} />)
    expect(container.querySelector('[data-prompt-dock]')).toBeNull()
    cleanup()
    const { container: c2 } = render(
      <Dock overrides={{ prompts: [{ ...BASH, status: 'resolved' }] }} />
    )
    expect(c2.querySelector('[data-prompt-dock]')).toBeNull()
  })

  it('a subagent prompt names the agent from the Task that spawned it', () => {
    const fetch = prompt(
      {
        toolName: 'WebFetch',
        input: { url: 'https://example.com/', prompt: 'title?' },
        agentId: 'a1'
      },
      { toolUseId: 'tu-fetch' }
    )
    const timeline = [
      {
        kind: 'tool',
        timestamp: 0,
        invocation: {
          id: 'tu-task',
          name: 'Task',
          input: { subagent_type: 'web-fetch' },
          status: 'pending'
        }
      },
      {
        kind: 'tool',
        timestamp: 0,
        parentToolUseId: 'tu-task',
        invocation: { id: 'tu-fetch', name: 'WebFetch', input: {}, status: 'pending' }
      }
    ] as unknown as TimelineItem[]
    setup([fetch], { timeline })
    expect(screen.getByText(/from the web-fetch agent/)).toBeTruthy()
  })
})

// --- AskUserQuestion ---

const COLOR = {
  question: 'Which color do you prefer?',
  header: 'Color',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'Pick red' },
    { label: 'Blue', description: 'Pick blue' }
  ]
}
const ask = (questions: unknown[]) =>
  prompt({ toolName: 'AskUserQuestion', input: { questions }, requiresUserInteraction: true })

describe('removal check that declines itself (bypass / auto)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('counts down to the automatic No, and says nothing without a deadline', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    setup([
      prompt({
        toolName: 'Bash',
        input: { command: 'rm "$f"' },
        decisionReason:
          "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal.",
        decisionReasonType: 'safetyCheck',
        autoDenyAt: 1_000_000 + 120_000
      })
    ])
    expect(screen.getByText('No answer in 2:00 declines it automatically')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(61_000)
    })
    expect(screen.getByText('No answer in 0:59 declines it automatically')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(120_000)
    })
    expect(screen.getByText('No answer in 0:00 declines it automatically')).toBeTruthy()
    cleanup()
    setup([BASH])
    expect(screen.queryByText(/declines it automatically/)).toBeNull()
  })
})

describe('question', () => {
  it('AskUserQuestion is answered in the composer: the dock shows nothing', () => {
    setup([ask([COLOR])])
    expect(document.querySelector('[data-prompt-dock]')).toBeNull()
    expect(keys.current).toBeNull()
  })

  it('a prompt behind a question waits for it', () => {
    setup([ask([COLOR]), { ...BASH, requestId: 'r2', toolUseId: 'tu2' }])
    expect(document.querySelector('[data-prompt-dock]')).toBeNull()
  })

  it('a prompt ahead of a question shows, with the count', () => {
    setup([BASH, { ...ask([COLOR]), requestId: 'r2', toolUseId: 'tu2' }])
    expect(screen.getByText('Bash command')).toBeTruthy()
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })
})

// --- ExitPlanMode ---

const PLAN = prompt({
  toolName: 'ExitPlanMode',
  input: { plan: '1. Write hello.txt' },
  requiresUserInteraction: true
})

describe('plan approval', () => {
  it('offers the TUI rows; auto mode when the account has it', () => {
    setup([PLAN], { autoModeAvailable: true })
    expect(screen.getByText('Ready to code?')).toBeTruthy()
    expect(
      screen.getByText(
        'Claude has written up a plan and is ready to execute. Would you like to proceed?'
      )
    ).toBeTruthy()
    expect(button(/^Yes, and use auto mode/)).toBeTruthy()
    expect(button(/^Yes, manually approve edits/)).toBeTruthy()
    expect(button(/^Tell Claude what to change/)).toBeTruthy()
  })

  it('approving switches the mode in the same answer — no hidden chat message', async () => {
    const { respondPermission, sendMessage } = setup([PLAN], { autoModeAvailable: true })
    await act(async () => fireEvent.click(button(/^Yes, and use auto mode/)))
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: {
        behavior: 'allow',
        updatedPermissions: [{ type: 'setMode', mode: 'auto', destination: 'session' }]
      },
      optionId: 'plan-auto'
    })
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('keep planning: the feedback goes back as the TUI rejection text', async () => {
    const { respondPermission } = setup([PLAN])
    fireEvent.click(button(/^Tell Claude what to change/))
    const field = screen.getByRole('textbox', { name: /Tell Claude what to change/ })
    fireEvent.change(field, { target: { value: 'add tests' } })
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }))
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: feedbackDenial('add tests'),
      optionId: 'plan-feedback'
    })
  })

  it('approve with this feedback (shift+tab): approve, then send the feedback as a message', async () => {
    const { respondPermission, sendMessage } = setup([PLAN])
    fireEvent.click(button(/^Tell Claude what to change/))
    const field = screen.getByRole('textbox', { name: /Tell Claude what to change/ })
    fireEvent.change(field, { target: { value: 'add tests' } })
    await act(async () => fireEvent.keyDown(field, { key: 'Tab', shiftKey: true }))
    expect(respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({ optionId: 'plan-accept-edits' })
    )
    expect(sendMessage).toHaveBeenCalledWith('add tests')
  })
})

describe('keys, as in the TUI', () => {
  it('plan: a number answers its row; ↓ Enter opens the feedback; Esc rejects and stops', async () => {
    const first = setup([PLAN])
    await act(async () => {
      press('1')
    })
    expect(first.respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({ optionId: 'plan-accept-edits' })
    )
    cleanup()
    setup([PLAN])
    press('ArrowDown')
    press('ArrowDown')
    press('Enter')
    expect(screen.getByRole('textbox', { name: /Tell Claude what to change/ })).toBeTruthy()
    cleanup()
    const third = setup([PLAN])
    await act(async () => {
      press('Escape')
    })
    expect(third.respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        optionId: 'plan-reject',
        decision: expect.objectContaining({ behavior: 'deny', interrupt: true })
      })
    )
  })
})

describe('taking focus', () => {
  const dock = (allowed: boolean, prompts: ChatPrompt[]) => (
    <PaneAutoFocusContext value={allowed}>
      <Dock autoFocus overrides={{ prompts, respondPermission: vi.fn(async () => true) }} />
    </PaneAutoFocusContext>
  )
  const inDock = () => !!document.activeElement?.closest('[data-prompt-dock]')
  const NEXT = prompt({ toolName: 'Bash', input: { command: 'ls' } }, { requestId: 'r2' })

  it('a new prompt takes focus, like the TUI dialog', () => {
    render(dock(true, [BASH]))
    expect(inDock()).toBe(true)
  })

  it('not where the panes keep off focus (Slay Mode before ⏎), nor as that host lets them', () => {
    const { rerender } = render(dock(false, [BASH]))
    expect(inDock()).toBe(false)
    // The host letting them (⏎ into the task) brings no new prompt: nothing moves.
    rerender(dock(true, [BASH]))
    expect(inDock()).toBe(false)
    // The next prompt, once it may, does.
    rerender(dock(true, [NEXT]))
    expect(inDock()).toBe(true)
  })
})

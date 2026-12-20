// @vitest-environment jsdom
import { createRef, useContext, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { appearanceDefaults, SetAppearanceSettingContext, TooltipProvider } from '@slayzone/ui'
import {
  type ChatAttachment,
  chatModelsView,
  type QueuedChatMessage
} from '@slayzone/terminal-contracts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const mutate = vi.fn()
/** Appearance writes go through the AppearanceProvider's hub-bound writer. */
const setAppearanceSetting = vi.fn(async (key: string, value: string) => {
  mutate({ key, value })
})

const { getFilePath } = vi.hoisted(() => ({ getFilePath: vi.fn(async () => null) }))
// Thumbnails resolve the artifact's file path through the app's uploader.
vi.mock('@slayzone/editor/hooks', () => ({
  useArtifactUpload: () => ({ uploadFiles: vi.fn(), getFilePath })
}))

import { ChatComposer, type ChatComposerProps } from './ChatComposer'
import { ChatViewContext, type ChatViewState } from './ChatViewContext'
import type { PromptKeyHandler } from './prompts/prompt-keys'
import { REJECT_MESSAGE } from './prompts/prompt-options'
import type { ChatPrompt } from '@slayzone/terminal/client'
import type { AutocompleteSource } from './autocomplete/types'

// jsdom ships no ResizeObserver; Radix popper content (Display popover, pill menus)
// only constructs/observes/disconnects one.
globalThis.ResizeObserver = class {
  observe() {
    // Never fires: no layout engine in jsdom.
  }
  unobserve() {
    // Nothing was observed.
  }
  disconnect() {
    // Nothing was observed.
  }
}

const att = (
  artifactId: string,
  name: string,
  over: Partial<ChatAttachment> = {}
): ChatAttachment => ({
  artifactId,
  name,
  kind: 'image',
  mediaType: 'image/png',
  size: 2048,
  ...over
})
const IMG = att('a', 'shot.png')
const queued = (id: string, send: string): QueuedChatMessage => ({
  id,
  tabId: 'tab-1',
  send,
  original: send,
  position: 0,
  createdAt: '2026-01-01'
})

let props: ChatComposerProps

function makeProps(over: Partial<ChatComposerProps> = {}): ChatComposerProps {
  return {
    appearance: appearanceDefaults,
    finalOnly: false,
    inFlight: false,
    mode: 'claude-chat',
    queuedMessages: [],
    removeQueue: vi.fn(() => Promise.resolve()),
    queueApi: {
      editable: true,
      onMove: vi.fn(() => Promise.resolve()),
      onHold: vi.fn(() => Promise.resolve(true)),
      onRelease: vi.fn(() => Promise.resolve()),
      onSave: vi.fn(() => Promise.resolve(true)),
      onSaveGone: vi.fn()
    },
    attachments: [],
    setAttachments: vi.fn(),
    attachmentsApi: {
      confirmation: null,
      pending: [],
      isDragging: false,
      addFiles: vi.fn(() => Promise.resolve()),
      onDragEnter: vi.fn(),
      onDragOver: vi.fn(),
      onDragLeave: vi.fn(),
      onDrop: vi.fn(),
      onPaste: vi.fn()
    },
    autocomplete: {
      show: false,
      active: null,
      selectedIndex: 0,
      setSelectedIndex: vi.fn(),
      accept: vi.fn(),
      close: vi.fn(),
      handleKeyDown: vi.fn(() => false),
      transformSubmit: vi.fn(() => null),
      bumpUsageFromMessage: vi.fn(() => Promise.resolve())
    },
    textareaRef: createRef<HTMLTextAreaElement>(),
    draft: '',
    setDraft: vi.fn(),
    setCursorPos: vi.fn(),
    onKeyDown: vi.fn(),
    handleSend: vi.fn(),
    handleStop: vi.fn(),
    historySearch: { open: false, entries: [], pick: vi.fn(), close: vi.fn() },
    usage: null,
    displaySessionEnded: false,
    handleRestart: vi.fn(),
    restarting: false,
    handleReset: vi.fn(),
    resetting: false,
    chatMode: 'auto-accept',
    handleModeChange: vi.fn(() => Promise.resolve()),
    autoCapability: { eligible: false, optedIn: false },
    chatModel: 'opus',
    handleModelChange: vi.fn(() => Promise.resolve()),
    modelChanging: false,
    chatEffort: 'high',
    handleEffortChange: vi.fn(() => Promise.resolve()),
    effortChanging: false,
    chatCollaboration: 'default',
    handleCollaborationChange: vi.fn(() => Promise.resolve()),
    collaborationChanging: false,
    chatFastMode: false,
    handleFastModeChange: vi.fn(() => Promise.resolve()),
    fastModeChanging: false,
    models: chatModelsView(over.mode ?? 'claude-chat', undefined),
    ...over
  }
}

/** The chat view around the composer (prompts); the default view has none. */
function ViewProvider({ view, children }: { view?: Partial<ChatViewState>; children: ReactNode }) {
  const base = useContext(ChatViewContext)
  if (!view) return <>{children}</>
  return (
    <ChatViewContext.Provider value={{ ...base, ...view }}>{children}</ChatViewContext.Provider>
  )
}

function setup(over: Partial<ChatComposerProps> = {}, view?: Partial<ChatViewState>) {
  props = makeProps(over)
  const client = new QueryClient()
  // A wrapper, not inline providers: `rerender` keeps it.
  return render(<ChatComposer {...props} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <SetAppearanceSettingContext.Provider value={setAppearanceSetting}>
          <ViewProvider view={view}>
            <TooltipProvider>{children}</TooltipProvider>
          </ViewProvider>
        </SetAppearanceSettingContext.Provider>
      </QueryClientProvider>
    )
  })
}

const textarea = () => screen.getByRole('textbox') as HTMLTextAreaElement
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name })

/** The switch in the same Display-option row as `label`. */
function switchFor(label: string): HTMLButtonElement {
  let el: HTMLElement | null = screen.getByText(label)
  while (el) {
    const found = el.querySelectorAll<HTMLButtonElement>('[role="switch"]')
    if (found.length === 1) return found[0]
    if (found.length > 1) break
    el = el.parentElement
  }
  throw new Error(`no switch for "${label}"`)
}

const openDisplay = () => fireEvent.click(button('Display options'))

// jsdom has no layout: the autocomplete menu scrolls its selected row into view.
const originalScrollIntoView = Element.prototype.scrollIntoView

beforeEach(() => {
  mutate.mockReset()
  setAppearanceSetting.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  Element.prototype.scrollIntoView = originalScrollIntoView
})

describe('ChatComposer queue', () => {
  it('lists queued messages under "Up next" with their count', () => {
    setup({ queuedMessages: [queued('q1', 'first'), queued('q2', 'second')] })
    expect(screen.getByText('Up next · 2')).toBeDefined()
    expect(screen.getByText('first')).toBeDefined()
    expect(screen.getByText('second')).toBeDefined()
  })

  it('cancelling a queued message removes it by id', () => {
    setup({ queuedMessages: [queued('q1', 'first'), queued('q2', 'second')] })
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel queued message' })[1])
    expect(props.removeQueue).toHaveBeenCalledWith('q2')
  })

  it('shows no queue section when nothing is queued', () => {
    setup()
    expect(screen.queryByText(/Up next/)).toBeNull()
  })
})

describe('ChatComposer attachments', () => {
  it('shows a chip per attachment (name + size); removing one drops only that index', () => {
    const other = att('b', 'notes.md', { kind: 'text', mediaType: 'text/plain', size: 300 })
    setup({ attachments: [IMG, other] })
    expect(screen.getByText('shot.png')).toBeDefined()
    expect(screen.getByText('2 KB')).toBeDefined()
    expect(screen.getByText('notes.md')).toBeDefined()
    fireEvent.click(screen.getAllByRole('button', { name: /Remove/ })[0])
    const update = vi.mocked(props.setAttachments).mock.lastCall?.[0]
    expect(typeof update).toBe('function')
    if (typeof update !== 'function') return
    expect(update([IMG, other])).toEqual([other])
  })

  it('shows each file still being attached', () => {
    setup({
      attachmentsApi: { ...makeProps().attachmentsApi, pending: [{ key: 'k', name: 'big.pdf' }] }
    })
    expect(screen.getByText(/Attaching big\.pdf/)).toBeDefined()
  })

  it('does not download a non-image to show a file chip', () => {
    getFilePath.mockClear()
    setup({
      attachments: [
        att('large', 'export.zip', { kind: 'file', mediaType: 'application/octet-stream' })
      ]
    })
    expect(screen.getByText('export.zip')).toBeDefined()
    expect(getFilePath).not.toHaveBeenCalled()
  })

  it('the large-file dialog names the upload and offers cancel and attach', () => {
    const file = new File([], 'export.zip')
    Object.defineProperty(file, 'size', { value: 60 * 1024 * 1024 })
    const confirmation = { largeFiles: [file], confirm: vi.fn(async () => {}), cancel: vi.fn() }
    setup({ attachmentsApi: { ...makeProps().attachmentsApi, confirmation } })
    expect(screen.getByRole('alertdialog').textContent).toContain('export.zip')
    expect(screen.getByText('60 MB')).toBeDefined()
    expect(button('Cancel')).toBeDefined()
    fireEvent.click(button('Attach'))
    expect(confirmation.confirm).toHaveBeenCalledOnce()
    expect(confirmation.cancel).not.toHaveBeenCalled()
  })

  it('pasting goes to the attachments hook (it decides what to take)', () => {
    setup()
    fireEvent.paste(textarea(), { clipboardData: { files: [] } })
    expect(props.attachmentsApi.onPaste).toHaveBeenCalled()
  })

  it('Claude: the paperclip picks files for the attachments hook', () => {
    setup()
    const input = screen.getByTestId('chat-attach-input') as HTMLInputElement
    const file = new File(['%PDF-1.7'], 'a.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(props.attachmentsApi.addFiles).toHaveBeenCalledWith([file])
    expect(button('Attach files')).toBeDefined()
  })

  it('Codex: the picker accepts all files', () => {
    setup({ mode: 'codex-chat' })
    expect(button('Attach files')).toBeDefined()
    expect(screen.getByTestId('chat-attach-input').getAttribute('accept')).toBeNull()
  })
})

describe('ChatComposer textarea', () => {
  it('typing updates the draft and the cursor position', () => {
    setup()
    fireEvent.change(textarea(), { target: { value: 'hey' } })
    expect(props.setDraft).toHaveBeenCalledWith('hey')
    expect(props.setCursorPos).toHaveBeenCalledWith(3)
  })

  it('forwards key presses to onKeyDown', () => {
    setup()
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(props.onKeyDown).toHaveBeenCalled()
  })

  it('a mouse-picked autocomplete row is accepted and the textarea refocused', () => {
    const source: AutocompleteSource<string> = {
      id: 'skills',
      detect: () => null,
      fetch: () => Promise.resolve([]),
      filter: (items) => items,
      getKey: (item) => item,
      render: (item) => item,
      accept: () => {}
    }
    const base = makeProps().autocomplete
    setup({
      autocomplete: {
        ...base,
        show: true,
        active: {
          match: { query: 'r', tokenStart: 0, tokenEnd: 2 },
          entries: [
            { item: 'review', source: source as AutocompleteSource },
            { item: 'refactor', source: source as AutocompleteSource }
          ],
          leadSourceId: 'skills'
        }
      }
    })
    fireEvent.mouseDown(screen.getByRole('option', { name: 'refactor' }))
    expect(props.autocomplete.accept).toHaveBeenCalledWith(1)
    expect(document.activeElement).toBe(textarea())
  })
})

describe('ChatComposer send / stop', () => {
  it('Send is disabled for an empty draft', () => {
    setup({ draft: '   ' })
    expect(button('Send').disabled).toBe(true)
  })

  it('Send is enabled with text and sends on click', () => {
    setup({ draft: 'hi' })
    const send = button('Send')
    expect(send.disabled).toBe(false)
    fireEvent.click(send)
    expect(props.handleSend).toHaveBeenCalled()
  })

  it('Send is enabled with only an attachment', () => {
    setup({ attachments: [IMG] })
    expect(button('Send').disabled).toBe(false)
  })

  it('Send stays pressable while a file is being attached (the send waits for it)', () => {
    setup({
      draft: 'hi',
      attachmentsApi: { ...makeProps().attachmentsApi, pending: [{ key: 'k', name: 'p.png' }] }
    })
    const send = button('Send')
    expect(send.disabled).toBe(false)
    fireEvent.click(send)
    expect(props.handleSend).toHaveBeenCalled()
  })

  it('a waiting send shows a spinner that cancels it, and locks the text', () => {
    const cancelWaitingSend = vi.fn()
    setup({
      draft: 'hi',
      sendWaiting: true,
      cancelWaitingSend,
      attachmentsApi: { ...makeProps().attachmentsApi, pending: [{ key: 'k', name: 'p.png' }] }
    })
    expect(screen.getByTestId('chat-send-waiting-note')).toBeTruthy()
    expect((document.querySelector('textarea') as HTMLTextAreaElement).readOnly).toBe(true)
    fireEvent.click(screen.getByTestId('chat-send-waiting'))
    expect(cancelWaitingSend).toHaveBeenCalledTimes(1)
  })

  it('while a turn runs, Stop replaces Send and stops on click', () => {
    setup({ inFlight: true, draft: 'hi' })
    expect(queryButton('Send')).toBeNull()
    fireEvent.click(button('Stop generation'))
    expect(props.handleStop).toHaveBeenCalled()
  })

  it('once Stop is pressed, the button says it is stopping until the turn closes', () => {
    setup({ inFlight: true, stopping: true })
    expect(queryButton('Stop generation')).toBeNull()
    expect(button('Stopping').getAttribute('aria-busy')).toBe('true')
  })
})

describe('ChatComposer names the provider', () => {
  it('Claude chat: "Ask Claude anything…"', () => {
    setup()
    expect(textarea().placeholder).toBe('Ask Claude anything…')
  })

  it('Codex chat: "Ask Codex anything…"', () => {
    setup({ mode: 'codex-chat', chatModel: 'gpt-5.5' })
    expect(textarea().placeholder).toBe('Ask Codex anything…')
  })
})

describe('ChatComposer ended session', () => {
  it('disables the textarea and Send, with a "Session ended" placeholder', () => {
    setup({ displaySessionEnded: true, draft: 'hi' })
    expect(textarea().disabled).toBe(true)
    expect(textarea().placeholder).toBe('Session ended')
    expect(button('Send').disabled).toBe(true)
  })

  it('offers a restart button in place of the pills', () => {
    setup({ displaySessionEnded: true })
    expect(queryButton(/^Agent mode:/)).toBeNull()
    fireEvent.click(button('Session ended, click to restart'))
    expect(props.handleRestart).toHaveBeenCalled()
  })

  it('the restart button is disabled while restarting', () => {
    setup({ displaySessionEnded: true, restarting: true })
    expect(button('Restarting…').disabled).toBe(true)
  })
})

describe('ChatComposer running session', () => {
  it('has no restart button: restarting lives in the task menu and palette', () => {
    setup({ inFlight: false })
    expect(screen.queryByRole('button', { name: /restart/i })).toBeNull()
  })
})

describe('switching to Bypass with a pending Claude approval', () => {
  function pendingBash(id: string, extra: Partial<ChatPrompt['request']> = {}): ChatPrompt {
    const request: ChatPrompt['request'] = {
      kind: 'permission-request',
      requestId: id,
      toolUseId: `tu-${id}`,
      toolName: 'Bash',
      input: { command: `npm test ${id}` },
      ...extra
    }
    return { ...request, request, status: 'pending', decision: null, optionId: null }
  }

  function chooseBypass() {
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Bypass permissions/ }))
  }

  it('switches first, then approves exactly the displayed request once', async () => {
    const { promise, resolve: finish } = Promise.withResolvers<void>()
    const handleModeChange = vi.fn(() => promise)
    const { respondPermission } = setupAsk([pendingBash('one'), pendingBash('two')], {
      chatMode: 'auto',
      handleModeChange
    })
    chooseBypass()
    expect(screen.getByText('npm test one')).toBeDefined()
    expect(screen.queryByText('npm test two')).toBeNull()
    expect(handleModeChange).not.toHaveBeenCalled()
    fireEvent.click(button('Switch and approve'))
    expect(handleModeChange).toHaveBeenCalledWith('bypass')
    expect(respondPermission).not.toHaveBeenCalled()
    await act(async () => finish())
    expect(respondPermission).toHaveBeenCalledExactlyOnceWith({
      requestId: 'one',
      decision: { behavior: 'allow' },
      optionId: 'yes'
    })
    expect(props.handleStop).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('keeps the original question open when switching only', async () => {
    const { respondPermission } = setupAsk([pendingBash('one')])
    chooseBypass()
    await act(async () => fireEvent.click(button('Switch only')))
    expect(props.handleModeChange).toHaveBeenCalledWith('bypass')
    expect(respondPermission).not.toHaveBeenCalled()
  })

  it('a rejected mode change never approves the tool', async () => {
    const { respondPermission } = setupAsk([pendingBash('one')], {
      handleModeChange: vi.fn(async () => {
        throw new Error('refused')
      })
    })
    chooseBypass()
    await act(async () => fireEvent.click(button('Switch and approve')))
    expect(respondPermission).not.toHaveBeenCalled()
    expect(button('Switch and approve').disabled).toBe(false)
  })

  it.each(['before', 'during'])(
    'a replacement request %s the switch never inherits approval',
    async (when) => {
      const respondPermission = vi.fn(async () => true)
      const { promise, resolve: finish } = Promise.withResolvers<void>()
      const handleModeChange = vi.fn(() => promise)
      const { rerender } = setup({ inFlight: true, handleModeChange })
      const panel = (id: string) => (
        <ViewProvider view={{ promptCards: true, prompts: [pendingBash(id)], respondPermission }}>
          <ChatComposer {...props} />
        </ViewProvider>
      )
      rerender(panel('one'))
      chooseBypass()
      const approve = button('Switch and approve')
      if (when === 'during') fireEvent.click(approve)
      rerender(panel('two'))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      if (when === 'during') await act(async () => finish())
      else expect(handleModeChange).not.toHaveBeenCalled()
      expect(respondPermission).not.toHaveBeenCalled()
    }
  )

  it('shows the file path alongside a proposed edit', () => {
    setupAsk([
      pendingBash('one', {
        toolName: 'Edit',
        input: { file_path: '/repo/file.ts', old_string: 'old', new_string: 'new' }
      })
    ])
    chooseBypass()
    expect(screen.getByText('/repo/file.ts')).toBeDefined()
    expect(screen.getByText('new')).toBeDefined()
  })

  it.each([
    { toolName: 'ExitPlanMode' },
    { requiresUserInteraction: true },
    { serverPolicyAskOnly: true },
    { decisionReasonType: 'safetyCheck' },
    { defaultToNo: true },
    { autoDenyAt: Date.now() + 120000 }
  ])('keeps a dedicated decision for %o', async (extra) => {
    const { respondPermission } = setupAsk([pendingBash('one', extra)])
    chooseBypass()
    await act(() => Promise.resolve())
    expect(props.handleModeChange).toHaveBeenCalledWith('bypass')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(respondPermission).not.toHaveBeenCalled()
  })
})

describe('ChatComposer pills', () => {
  it('Codex running: choosing permissions asks when to apply, without changing them yet', () => {
    setup({ mode: 'codex-chat', chatMode: 'auto-accept-edits', inFlight: true })
    expect(button(/^Agent mode:/).disabled).toBe(false)
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Full access/ }))
    expect(screen.getByRole('alertdialog')).toBeDefined()
    expect(props.handleModeChange).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'))
    expect(props.handleModeChange).not.toHaveBeenCalled()
  })

  it('Codex running: next turn changes permissions without stopping', async () => {
    setup({ mode: 'codex-chat', chatMode: 'auto-accept-edits', inFlight: true })
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Full access/ }))
    fireEvent.click(button('Apply next turn'))
    await act(() => Promise.resolve())
    expect(props.handleModeChange).toHaveBeenCalledWith('full-access')
    expect(props.handleStop).not.toHaveBeenCalled()
  })

  it('Codex running: stop and resume requests an atomic permission change', async () => {
    setup({ mode: 'codex-chat', chatMode: 'auto-accept-edits', inFlight: true })
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Full access/ }))
    fireEvent.click(button('Stop and resume'))
    await act(() => Promise.resolve())
    expect(props.handleModeChange).toHaveBeenCalledWith('full-access', { stopAndResume: true })
    expect(props.handleStop).not.toHaveBeenCalled()
    expect(props.handleSend).not.toHaveBeenCalled()
  })

  it('Codex running: a failed change keeps the timing choice available to retry', async () => {
    setup({
      mode: 'codex-chat',
      chatMode: 'auto-accept-edits',
      inFlight: true,
      handleModeChange: vi.fn(() => Promise.reject(new Error('Cannot interrupt')))
    })
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Full access/ }))
    fireEvent.click(button('Stop and resume'))
    await act(() => Promise.resolve())
    expect(screen.getByRole('alertdialog')).toBeDefined()
    expect(button('Stop and resume').disabled).toBe(false)
  })

  it('mode, model and effort pills show when idle and are enabled', () => {
    setup()
    expect(button(/^Agent mode:/).disabled).toBe(false)
    expect(button(/^Chat model:/).disabled).toBe(false)
    expect(button(/^Reasoning effort:/).disabled).toBe(false)
  })

  it('Claude running: mode, model and effort stay switchable (applied live)', () => {
    setup({ inFlight: true })
    expect(button(/^Agent mode:/).disabled).toBe(false)
    expect(button(/^Chat model:/).disabled).toBe(false)
    expect(button(/^Reasoning effort:/).disabled).toBe(false)
  })

  it('Claude running: choosing a mode applies it at once, without stopping', () => {
    setup({ inFlight: true, chatMode: 'auto-accept' })
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Plan/ }))
    expect(props.handleModeChange).toHaveBeenCalledWith('plan')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(props.handleStop).not.toHaveBeenCalled()
  })

  it('Codex running: the model is disabled while a turn runs', () => {
    setup({ mode: 'codex-chat', chatModel: 'gpt-5.5', inFlight: true })
    expect(button(/^Chat model:/).disabled).toBe(true)
  })

  it('the model pill is disabled while a model change is applied', () => {
    setup({ modelChanging: true })
    expect(button(/^Chat model:/).disabled).toBe(true)
  })

  it('model and effort pills are hidden until the model is known', () => {
    setup({ chatModel: null })
    expect(queryButton(/^Chat model:/)).toBeNull()
    expect(queryButton(/^Reasoning effort:/)).toBeNull()
  })

  it('the effort pill is hidden for a model without an effort lever', () => {
    setup({ chatModel: 'haiku' })
    expect(queryButton(/^Reasoning effort:/)).toBeNull()
  })

  it('the collaboration pill shows for codex-chat only', () => {
    setup()
    expect(queryButton(/^Collaboration mode:/)).toBeNull()
    cleanup()
    setup({ mode: 'codex-chat', chatMode: 'auto-accept-edits', chatModel: 'gpt-5.5' })
    expect(button(/^Collaboration mode:/)).toBeDefined()
  })

  it('Codex: the model pill offers the models the CLI listed, the effort pill that model’s levels', () => {
    setup({
      mode: 'codex-chat',
      chatModel: 'gpt-6-luna',
      chatEffort: 'medium',
      models: chatModelsView('codex-chat', [
        {
          id: 'gpt-6-luna',
          label: 'GPT-6 Luna',
          supportsEffort: true,
          isDefault: true,
          efforts: [
            { id: 'low', label: 'Low' },
            { id: 'medium', label: 'Medium' },
            { id: 'ultra', label: 'Ultra' }
          ]
        },
        { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', supportsEffort: true, efforts: [] }
      ])
    })
    fireEvent.keyDown(button(/^Chat model: GPT-6 Luna/), { key: 'Enter' })
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      expect.stringContaining('GPT-6 Luna'),
      expect.stringContaining('GPT-6.1 Sol')
    ])
    cleanup()
    setup({
      mode: 'codex-chat',
      chatModel: 'gpt-6-luna',
      chatEffort: 'medium',
      models: chatModelsView('codex-chat', [
        {
          id: 'gpt-6-luna',
          label: 'GPT-6 Luna',
          supportsEffort: true,
          efforts: [
            { id: 'low', label: 'Low' },
            { id: 'medium', label: 'Medium' },
            { id: 'ultra', label: 'Ultra' }
          ]
        }
      ])
    })
    fireEvent.keyDown(button(/^Reasoning effort: Medium/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Ultra/ }))
    expect(props.handleEffortChange).toHaveBeenCalledWith('ultra')
  })

  it('Codex with no model known yet (getModel → empty): the pill says Default', () => {
    setup({ mode: 'codex-chat', chatModel: '' })
    expect(button(/^Chat model: Default/)).toBeDefined()
  })

  it('Codex before it listed models: the model pill says Default, no effort pill', () => {
    setup({ mode: 'codex-chat', chatModel: 'gpt-5.5' })
    expect(button(/^Chat model: Default/)).toBeDefined()
    expect(queryButton(/^Reasoning effort/)).toBeNull()
  })

  it('a rejected mode change is swallowed', async () => {
    setup({ handleModeChange: vi.fn(() => Promise.reject(new Error('respawn failed'))) })
    fireEvent.keyDown(button(/^Agent mode:/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /Plan mode/ }))
    expect(props.handleModeChange).toHaveBeenCalledWith('plan')
    // An unhandled rejection here would fail the run.
    await act(() => Promise.resolve())
  })

  it('does not show keyboard hints below the composer', () => {
    const appearance = { ...appearanceDefaults, chatWidth: 'wide' as const }
    const { rerender } = setup({ appearance })
    expect(screen.queryByText('Enter to send · Shift+Enter for newline')).toBeNull()
    rerender(<ChatComposer {...makeProps({ appearance, inFlight: true })} />)
    expect(screen.queryByText('Enter to queue · Shift+Enter for newline')).toBeNull()
  })
})

describe('ChatComposer Display options', () => {
  it.each([
    ['Full-width messages', 'chat_width', 'wide'],
    ['Expand file edits', 'chat_file_edits_open_by_default', '0'],
    ['Message details', 'chat_show_message_meta', '0'],
    ['Expand artifacts in chat', 'chat_expand_artifacts', '0'],
    ['Open new artifacts in panel', 'chat_open_artifact_panel', '1']
  ])('"%s" writes %s through the appearance writer', async (label, key, value) => {
    setup()
    openDisplay()
    fireEvent.click(switchFor(label))
    await waitFor(() => expect(setAppearanceSetting).toHaveBeenCalledWith(key, value))
  })

  it('toggles when clicking the option label', async () => {
    setup()
    openDisplay()
    fireEvent.click(screen.getByText('Message details'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ key: 'chat_show_message_meta', value: '0' })
    )
  })

  it('turning an option on writes "1"', async () => {
    setup({ appearance: { ...appearanceDefaults, chatShowMessageMeta: false } })
    openDisplay()
    fireEvent.click(switchFor('Message details'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ key: 'chat_show_message_meta', value: '1' })
    )
  })

  it('shows all options in sections without an expansion button', async () => {
    setup()
    openDisplay()
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull()
    for (const name of ['Layout', 'Conversation', 'Activity', 'Scrolling']) {
      expect(screen.getByRole('region', { name })).toBeDefined()
    }
    expect(screen.getAllByRole('switch')).toHaveLength(14)
    fireEvent.click(switchFor('Wrap code lines'))
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ key: 'chat_wrap_code', value: '1' }))
    expect(screen.getByRole('switch', { name: 'Auto-scroll' })).toBeDefined()
  })

  it('turns tool calls off with a binary switch', async () => {
    setup()
    openDisplay()
    expect(screen.queryByRole('combobox', { name: 'Tool calls' })).toBeNull()
    fireEvent.click(switchFor('Tool calls'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ key: 'chat_show_activity_tools', value: '0' })
    )
  })

  it('turns hidden tool calls on with a binary switch', async () => {
    setup({ appearance: { ...appearanceDefaults, chatShowActivityTools: false } })
    openDisplay()
    fireEvent.click(switchFor('Tool calls'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ key: 'chat_show_activity_tools', value: '1' })
    )
  })

  it('hides activity filters when activities are off, but keeps preview independent', async () => {
    setup({ appearance: { ...appearanceDefaults, chatShowActivities: false } })
    openDisplay()
    expect(screen.queryByRole('switch', { name: 'Messages' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Thinking' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Tool calls' })).toBeNull()
    expect(screen.getByRole('switch', { name: 'Preview latest activity' })).toBeDefined()
  })

  it('shows messages outside Activities: writes its key; the Messages filter then has no use', async () => {
    setup()
    openDisplay()
    fireEvent.click(switchFor('Show messages outside Activities'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({
        key: 'chat_show_messages_outside_activities',
        value: '1'
      })
    )
    cleanup()
    setup({ appearance: { ...appearanceDefaults, chatShowMessagesOutsideActivities: true } })
    openDisplay()
    expect(screen.queryByRole('switch', { name: 'Messages' })).toBeNull()
    expect(screen.getByRole('switch', { name: 'Thinking' })).toBeDefined()
    expect(screen.getByRole('switch', { name: 'Tool calls' })).toBeDefined()
    fireEvent.click(switchFor('Show messages outside Activities'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({
        key: 'chat_show_messages_outside_activities',
        value: '0'
      })
    )
  })

  it('flips the switch and shows it busy before the slow write starts', async () => {
    let settle: () => void = () => {}
    setAppearanceSetting.mockImplementationOnce(
      (key, value) =>
        new Promise<void>((resolve) => {
          mutate({ key, value })
          settle = resolve
        })
    )
    const { rerender } = setup()
    openDisplay()
    const toggle = switchFor('Show activities')
    fireEvent.click(toggle)
    // The click paints first: the write (which re-renders every chat) waits for it.
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.getAttribute('aria-busy')).toBe('true')
    expect(setAppearanceSetting).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith({ key: 'chat_show_activities', value: '0' })
    )
    // A second click while the write runs is ignored.
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    rerender(
      <ChatComposer
        {...makeProps({ appearance: { ...appearanceDefaults, chatShowActivities: false } })}
      />
    )
    await act(async () => settle())
    expect(toggle.getAttribute('aria-busy')).toBeNull()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(setAppearanceSetting).toHaveBeenCalledTimes(1)
  })

  it('a failed write drops the busy state and shows the saved value again', async () => {
    setAppearanceSetting.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    setup()
    openDisplay()
    const toggle = switchFor('Message details')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBeNull())
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })

  it.each([
    ['Preview latest activity', 'chat_preview_latest_activity'],
    ['Show activities', 'chat_show_activities'],
    ['Messages', 'chat_show_activity_messages'],
    ['Thinking', 'chat_show_thinking']
  ])('persists %s independently', async (label, key) => {
    setup()
    openDisplay()
    fireEvent.click(switchFor(label))
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ key, value: '0' }))
  })
})

describe('ChatComposer Reset', () => {
  it('resets on click', () => {
    setup()
    fireEvent.click(button('Reset chat'))
    expect(props.handleReset).toHaveBeenCalled()
  })

  it('is disabled while a reset runs', () => {
    setup({ resetting: true })
    expect(button('Reset chat').disabled).toBe(true)
  })
})

describe('ChatComposer argument hint', () => {
  it('shows the hint as ghost text after the draft', () => {
    setup({ draft: '/x ', argumentHint: '<fruit> <count>' })
    const ghost = screen.getByTestId('chat-argument-hint')
    expect(ghost.textContent).toContain('<fruit> <count>')
  })

  it('no hint, no ghost', () => {
    setup({ draft: '/x ' })
    expect(screen.queryByTestId('chat-argument-hint')).toBeNull()
  })
})

// --- AskUserQuestion, answered in the composer ---

const COLOR = {
  question: 'Which color do you prefer?',
  header: 'Color',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'Pick red' },
    { label: 'Blue', description: 'Pick blue' }
  ]
}
const FRUITS = {
  question: 'Which fruits?',
  header: 'Fruits',
  multiSelect: true,
  options: [
    { label: 'Apple', description: '' },
    { label: 'Pear', description: '' }
  ]
}
const LAYOUT = {
  question: 'Which layout?',
  header: 'Layout',
  multiSelect: false,
  options: [
    { label: 'Stacked', description: 'one above the other', preview: '[header]\n[content]' },
    { label: 'Side by side', description: 'next to each other', preview: '[header|content]' }
  ]
}

function askPrompt(questions: unknown[], requestId = 'r1'): ChatPrompt {
  const input = { questions }
  return {
    requestId,
    toolUseId: `tu-${requestId}`,
    toolName: 'AskUserQuestion',
    input,
    request: {
      kind: 'permission-request',
      requestId,
      toolUseId: `tu-${requestId}`,
      toolName: 'AskUserQuestion',
      input,
      requiresUserInteraction: true
    },
    status: 'pending',
    decision: null,
    optionId: null
  }
}

let keysRef: { current: PromptKeyHandler | null } = { current: null }

function setupAsk(prompts: ChatPrompt[], over: Partial<ChatComposerProps> = {}) {
  const respondPermission = vi.fn(async () => true)
  keysRef = { current: null }
  setup(
    { inFlight: true, draft: 'my draft', promptKeysRef: keysRef, ...over },
    { promptCards: true, prompts, respondPermission, submittingPrompts: new Set() }
  )
  return { respondPermission }
}

/** A key the panel routes to the prompt (focus outside text fields). */
function press(key: string, init: KeyboardEventInit = {}): boolean {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  let handled = false
  act(() => {
    handled = keysRef.current?.(e) ?? false
  })
  return handled
}

const answerField = () => screen.getByPlaceholderText(/^Or type an answer/) as HTMLTextAreaElement
const answered = (answers: Record<string, string>) =>
  expect.objectContaining({
    optionId: 'answer',
    decision: expect.objectContaining({
      behavior: 'allow',
      updatedInput: expect.objectContaining({ answers })
    })
  })

describe('ChatComposer question', () => {
  it('shows the question and its options in the composer; the answer field replaces the input', () => {
    setupAsk([askPrompt([COLOR])])
    expect(screen.getByText('Claude asks')).toBeTruthy()
    expect(screen.getByText('Which color do you prefer?')).toBeTruthy()
    expect(screen.getByText('Color')).toBeTruthy()
    expect(button(/^1\s*Red/)).toBeTruthy()
    expect(screen.getByText('Pick blue')).toBeTruthy()
    expect(answerField()).toBeTruthy()
  })

  it('the draft is kept out of sight while the question waits', () => {
    setupAsk([askPrompt([COLOR])])
    expect(answerField().value).toBe('')
    const draft = screen.getByPlaceholderText('Ask Claude anything…') as HTMLTextAreaElement
    expect(draft.value).toBe('my draft')
    expect(draft.closest('[hidden]')).not.toBeNull()
  })

  it('model, mode, effort and the paperclip are locked while a question waits', () => {
    setupAsk([askPrompt([COLOR])])
    expect(button(/^Agent mode:/).disabled).toBe(true)
    expect(button(/^Chat model:/).disabled).toBe(true)
    expect(button(/^Reasoning effort:/).disabled).toBe(true)
    expect(button('Attach files').disabled).toBe(true)
  })

  it("Send answer takes the Stop button's place; nothing to send until answered", () => {
    setupAsk([askPrompt([COLOR, FRUITS])])
    expect(button('Send answer').disabled).toBe(true)
  })

  it('the turn can still be stopped, from the footer', () => {
    setupAsk([askPrompt([COLOR])])
    fireEvent.click(button('Stop generation'))
    expect(props.handleStop).toHaveBeenCalled()
  })

  it('one single-select question: a pick sends at once', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR])])
    await act(async () => fireEvent.click(button(/^2\s*Blue/)))
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: {
        behavior: 'allow',
        updatedInput: { questions: [COLOR], answers: { 'Which color do you prefer?': 'Blue' } }
      },
      optionId: 'answer'
    })
  })

  it('several questions: picks collect, Send answer sends them all', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR, FRUITS])])
    expect(screen.getByText('Claude asks · 2 questions')).toBeTruthy()
    expect(screen.getByText('Pick any')).toBeTruthy()
    fireEvent.click(button(/^1\s*Red/))
    fireEvent.click(button(/^2\s*Blue/))
    fireEvent.click(button(/^1\s*Apple/))
    fireEvent.click(button(/^2\s*Pear/))
    expect(respondPermission).not.toHaveBeenCalled()
    expect(button(/^2\s*Blue/).getAttribute('aria-pressed')).toBe('true')
    await act(async () => fireEvent.click(button('Send answer')))
    expect(respondPermission).toHaveBeenCalledWith(
      answered({ 'Which color do you prefer?': 'Blue', 'Which fruits?': 'Apple, Pear' })
    )
  })

  it('a typed answer replaces the pick; Enter sends it, Shift+Enter is a new line', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR])])
    const field = answerField()
    fireEvent.change(field, { target: { value: 'Green' } })
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
    expect(respondPermission).not.toHaveBeenCalled()
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }))
    expect(respondPermission).toHaveBeenCalledWith(
      answered({ 'Which color do you prefer?': 'Green' })
    )
  })

  it('several questions: the answer field names the question it answers', () => {
    setupAsk([askPrompt([COLOR, FRUITS])])
    expect(answerField().placeholder).toBe('Or type an answer for Color…')
    fireEvent.click(button(/^1\s*Red/))
    expect(answerField().placeholder).toBe('Or type an answer for Fruits…')
  })

  it("previews: the focused option's preview; notes ride along as annotations", async () => {
    const { respondPermission } = setupAsk([askPrompt([LAYOUT])])
    fireEvent.click(button(/^1\s*Stacked/))
    expect(respondPermission).not.toHaveBeenCalled()
    expect(
      screen.getByText(
        (_t, el) => el?.tagName === 'PRE' && el.textContent === '[header]\n[content]'
      )
    ).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Add notes on this design…'), {
      target: { value: 'slimmer header' }
    })
    await act(async () => fireEvent.click(button('Send answer')))
    expect(respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: expect.objectContaining({
          updatedInput: expect.objectContaining({
            answers: { 'Which layout?': 'Stacked' },
            annotations: {
              'Which layout?': { preview: '[header]\n[content]', notes: 'slimmer header' }
            }
          })
        })
      })
    )
  })

  it('Skip declines only the question: the reject text, no stop', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR])])
    await act(async () => fireEvent.click(button('Skip')))
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: 'r1',
      decision: { behavior: 'deny', message: REJECT_MESSAGE },
      optionId: 'decline'
    })
    expect(props.handleStop).not.toHaveBeenCalled()
  })

  it('Discuss hands the questions back to Claude', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR])])
    await act(async () => fireEvent.click(button('Discuss')))
    expect(respondPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        optionId: 'clarify',
        decision: expect.objectContaining({ behavior: 'deny' })
      })
    )
  })

  it('more prompts waiting: "1 of N"', () => {
    setupAsk([askPrompt([COLOR], 'r1'), askPrompt([FRUITS], 'r2')])
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })

  it('without prompt cards (Codex) the composer stays as it is', () => {
    keysRef = { current: null }
    setup(
      { inFlight: true, promptKeysRef: keysRef },
      { promptCards: false, prompts: [askPrompt([COLOR])] }
    )
    expect(screen.queryByText('Claude asks')).toBeNull()
    expect(button('Stop generation')).toBeTruthy()
  })
})

describe('ChatComposer question keys', () => {
  const focused = () =>
    Array.from(document.querySelectorAll('[data-key-focus="true"]')).map((el) =>
      (el.textContent ?? '').trim()
    )

  it('a number picks: one question sends at once', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR])])
    await act(async () => {
      expect(press('2')).toBe(true)
    })
    expect(respondPermission).toHaveBeenCalledWith(
      answered({ 'Which color do you prefer?': 'Blue' })
    )
  })

  it('↑/↓ move, Enter picks and moves on; Enter on a picked row sends', async () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR, FRUITS])])
    expect(focused()).toEqual([expect.stringContaining('Red')])
    press('ArrowDown')
    expect(focused()).toEqual([expect.stringContaining('Blue')])
    press('ArrowUp')
    press('Enter') // Red, then on to the fruits
    expect(focused()).toEqual([expect.stringContaining('Apple')])
    press('1') // Apple
    press('ArrowDown')
    press('Enter') // Pear
    expect(respondPermission).not.toHaveBeenCalled()
    await act(async () => {
      press('Enter') // all answered: Enter on a multi-select row sends
    })
    expect(respondPermission).toHaveBeenCalledWith(
      answered({ 'Which color do you prefer?': 'Red', 'Which fruits?': 'Apple, Pear' })
    )
  })

  it('Tab / Shift+Tab switch question', () => {
    setupAsk([askPrompt([COLOR, FRUITS])])
    press('Tab')
    expect(focused()).toEqual([expect.stringContaining('Apple')])
    press('Tab', { shiftKey: true })
    expect(focused()).toEqual([expect.stringContaining('Red')])
  })

  it('the number after the last option, or any letter, goes to the answer field', () => {
    setupAsk([askPrompt([COLOR])])
    expect(press('3')).toBe(true)
    expect(document.activeElement).toBe(answerField())
    expect(press('1')).toBe(false) // typing there is not keys
    act(() => (document.activeElement as HTMLElement).blur())
    expect(press('g')).toBe(false) // the letter types into the field
    expect(document.activeElement).toBe(answerField())
  })

  it('Esc skips the question', () => {
    const { respondPermission } = setupAsk([askPrompt([COLOR])])
    press('Escape')
    expect(respondPermission).toHaveBeenCalledWith(expect.objectContaining({ optionId: 'decline' }))
  })
})

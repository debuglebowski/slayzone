import { useEffect, useRef, type RefObject } from 'react'
import { nextAgentMode, type AgentMode, type AutoModeCapability } from '@slayzone/ui'
import { chatModesForMode } from '@slayzone/terminal-contracts'
import { usePaneAutoFocus } from '../pane-auto-focus'
import type { CallbackRef } from './useFollowBottom'
import { isTypingTarget, type PromptKeyHandler } from './prompts/prompt-keys'

/** The TUI's double-press window (Claude Code 2.1.314: 800 ms). */
export const DOUBLE_ESC_MS = 800

export interface UseChatPanelKeyboardOpts {
  panelRef: RefObject<HTMLDivElement | null>
  scrollRef: CallbackRef<HTMLElement>
  search: { requestOpen: () => void }
  inFlight: boolean
  chatMode: AgentMode
  handleModeChange: (next: AgentMode) => Promise<unknown>
  autoCapability: AutoModeCapability
  autocomplete: { show: boolean }
  handleStop: () => void | Promise<void>
  mode: string
  /**
   * The prompt dock's key handler while a prompt waits (`prompts/prompt-keys.ts`).
   * It sees every key first; a key it consumes means nothing else here (Esc
   * answers the prompt instead of stopping the turn).
   */
  promptKeysRef?: RefObject<PromptKeyHandler | null>
  /**
   * The side-question card (`/btw`) is open: Esc closes it — after a pending
   * prompt had its turn, before Esc stops a running turn.
   */
  onDismissSideQuestion?: () => void
  /** The composer's textarea: Esc Esc counts from it, or from no field at all. */
  composerRef?: RefObject<HTMLTextAreaElement | null>
  /** The composer holds nothing (no text, no files). */
  draftEmpty?: boolean
  /**
   * Esc Esc with a nonempty composer clears its text and attachments — the
   * composer's `discardDraft`, which keeps them recoverable (prompt history + Undo).
   */
  onClearDraft?: () => void
  /**
   * Esc Esc with no turn running and an empty composer — the TUI's double-Esc,
   * which opens rewind. Absent: Esc Esc means nothing (no rewind).
   */
  onDoubleEscape?: () => void
  /** Scroll to the previous (-1) or next (1) user turn (the turn outline's keys). */
  jumpTurn?: (dir: -1 | 1) => void
  /** Cmd+↓: to the end AND follow it again (`useFollowBottom.scrollToBottom`). */
  scrollToBottom?: () => void
  /** Cmd+↑: stop following the end first (`useFollowBottom.unstick`). */
  unstick?: () => void
}

/**
 * On screen: a hidden tab's pane is `visibility: hidden` + `content-visibility:
 * hidden` (HIDDEN_PANE_CLASS), so its panels keep their boxes — `offsetParent`
 * alone would call every mounted panel visible.
 */
function isOnScreen(el: HTMLElement): boolean {
  // A page sliding out of Slay Mode still paints, as does a tab behind it.
  if (el.closest('[inert]')) return false
  return typeof el.checkVisibility === 'function'
    ? el.checkVisibility({ visibilityProperty: true })
    : el.offsetParent !== null
}

const onScreenByEvent = new WeakMap<Event, HTMLElement[]>()

/**
 * The chat panels on screen as `e` is dispatched. Every mounted panel (one per
 * open chat tab) has its own window listener: looked up once per event, not once
 * per panel — per panel it was a whole-document query each, on every key.
 */
function chatPanelsOnScreen(e: Event): HTMLElement[] {
  let found = onScreenByEvent.get(e)
  if (!found) {
    found = Array.from(document.querySelectorAll<HTMLElement>('[data-chat-panel]')).filter(
      isOnScreen
    )
    onScreenByEvent.set(e, found)
  }
  return found
}

/**
 * A text field has focus whose caret can still move toward `edge` — not yet
 * collapsed there (a selection counts as movable: the key collapses it).
 * Content-editable fields and inputs without a selection API never claim it.
 */
function caretCanMove(el: Element | null, edge: 'start' | 'end'): boolean {
  if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) return false
  const { selectionStart: start, selectionEnd: end } = el
  if (start === null || end === null) return false // input types without a selection
  if (start !== end) return true
  return edge === 'start' ? start > 0 : start < el.value.length
}

/**
 * Window-level keydown handler scoped to the chat panel that owns focus:
 *
 *   - Cmd/Ctrl+F → open in-chat search
 *   - Cmd/Ctrl+↑ / ↓ → jump timeline to top / bottom (in a text field: once the
 *     caret already sits at its start / end — before that the caret moves)
 *   - Cmd+Alt+↑ / ↓ (macOS) or Alt+PgUp / PgDn → previous / next user turn
 *     (Ctrl+Alt+arrows is the desktop's workspace switch on Windows / Linux)
 *   - Shift+Tab → cycle agent permission mode (parity with the terminal; skipped
 *     while in flight or while autocomplete owns Tab)
 *   - Esc → close an open side question (`/btw`), else stop the in-flight turn
 *     (defers to autocomplete's own Esc)
 *   - Esc Esc (within 800 ms, no turn running, empty composer, from the composer
 *     or no field) → rewind (`onDoubleEscape`), like the TUI. A nonempty
 *     composer instead clears its draft (`onClearDraft`).
 *   - a pending prompt's keys (1/2/3, ↑/↓, Enter, Esc, Tab) go to the prompt
 *     dock first
 *
 * Focus scoping matters: multiple chat tabs stay mounted (display:none) and a
 * window-level listener would otherwise fire in every panel at once. The
 * `isFocusedHere` heuristic claims ownership when an element inside this panel
 * is focused, or when nothing is focused (body) and this is the only
 * `[data-chat-panel]` on screen (`chatPanelsOnScreen`).
 */
export function useChatPanelKeyboard({
  panelRef,
  scrollRef,
  search,
  inFlight,
  chatMode,
  handleModeChange,
  autoCapability,
  autocomplete,
  handleStop,
  mode,
  promptKeysRef,
  onDismissSideQuestion,
  composerRef,
  draftEmpty = false,
  onClearDraft,
  onDoubleEscape,
  jumpTurn,
  scrollToBottom,
  unstick
}: UseChatPanelKeyboardOpts): void {
  // When the last Esc that could start a double-Esc was pressed (0: none). A
  // ref, not effect-local: the listener below is reinstalled whenever a
  // dependency changes (a re-render with a new callback identity, a streamed
  // row), and that must not drop a gesture half-way through its two presses.
  const armedAtRef = useRef(0)
  // Slay Mode can deliberately park the keyboard outside all panels. In that case
  // a sole chat must not answer a prompt just because body has focus.
  const mayClaimBody = usePaneAutoFocus()
  useEffect(() => {
    // Focus inside the panel; or nothing focused (body) and this is the only
    // chat panel on screen.
    const isFocusedHere = (e: KeyboardEvent): boolean => {
      const root = panelRef.current
      if (!root) return false
      const active = document.activeElement
      if (active && root.contains(active)) return !active.closest('[inert]')
      if (!mayClaimBody || active !== document.body) return false
      const onScreen = chatPanelsOnScreen(e)
      return onScreen.length === 1 && onScreen[0] === root
    }
    const handler = (e: KeyboardEvent): void => {
      if (!isFocusedHere(e)) return
      if (e.key !== 'Escape') armedAtRef.current = 0
      // A key a field already handled (the prompt's feedback Enter / Esc) is
      // not the prompt's.
      if (!e.defaultPrevented && !autocomplete.show && promptKeysRef?.current?.(e)) {
        armedAtRef.current = 0
        e.preventDefault()
        return
      }
      const mod = e.metaKey || e.ctrlKey
      const turnDir =
        e.altKey && !e.shiftKey && !e.ctrlKey
          ? e.metaKey
            ? e.key === 'ArrowUp'
              ? -1
              : e.key === 'ArrowDown'
                ? 1
                : 0
            : e.key === 'PageUp'
              ? -1
              : e.key === 'PageDown'
                ? 1
                : 0
          : 0
      if (turnDir !== 0 && jumpTurn) {
        e.preventDefault()
        jumpTurn(turnDir)
        return
      }
      if (mod && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault()
        search.requestOpen()
        return
      }
      // In a text field Cmd/Ctrl+↑ / ↓ move the caret to its start / end first
      // (native); only from there do they jump the timeline. An empty composer
      // is already at both ends, so it jumps at once.
      if (mod && e.key === 'ArrowUp' && caretCanMove(document.activeElement, 'start')) return
      if (mod && e.key === 'ArrowDown' && caretCanMove(document.activeElement, 'end')) return
      if (mod && e.key === 'ArrowUp') {
        e.preventDefault()
        // Not following the end any more: rows loading above (paged history)
        // must not pull the view back down to it.
        unstick?.()
        scrollRef.current?.scrollTo({ top: 0 })
        return
      }
      if (mod && e.key === 'ArrowDown') {
        e.preventDefault()
        if (scrollToBottom) {
          scrollToBottom()
          return
        }
        const el = scrollRef.current
        if (el) el.scrollTo({ top: el.scrollHeight })
        return
      }
      // Shift+Tab cycles agent permission mode whenever the chat panel owns
      // focus — parity with the terminal. Skipped while a turn is in flight (mode
      // change kills + respawns the subprocess) or while autocomplete consumes
      // Tab to accept the current selection.
      if (e.key === 'Tab' && e.shiftKey && !mod && !e.altKey) {
        if (autocomplete.show) return
        e.preventDefault()
        if (inFlight) return
        const next = nextAgentMode(chatMode, autoCapability.optedIn, chatModesForMode(mode))
        handleModeChange(next).catch(() => {
          /* toast already shown by hook */
        })
      }
      // Esc stops the in-flight turn — Claude CLI parity. Defers to autocomplete
      // (which uses Esc to close itself). No-op when nothing is in flight.
      if (e.key === 'Escape' && !mod && !e.altKey && !e.shiftKey) {
        if (e.repeat) return
        if (autocomplete.show) {
          armedAtRef.current = 0
          return
        }
        if (onDismissSideQuestion && !e.defaultPrevented) {
          armedAtRef.current = 0
          e.preventDefault()
          onDismissSideQuestion()
          return
        }
        if (inFlight) {
          armedAtRef.current = 0
          e.preventDefault()
          void handleStop()
          return
        }
        const active = document.activeElement
        const fromComposer = active === composerRef?.current || !isTypingTarget(active)
        const action = draftEmpty ? onDoubleEscape : onClearDraft
        if (!action || e.defaultPrevented || !fromComposer) {
          armedAtRef.current = 0
          return
        }
        const now = Date.now()
        if (armedAtRef.current > 0 && now - armedAtRef.current <= DOUBLE_ESC_MS) {
          armedAtRef.current = 0
          e.preventDefault()
          action()
        } else {
          armedAtRef.current = now
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [
    mayClaimBody,
    panelRef,
    scrollRef,
    search,
    inFlight,
    chatMode,
    handleModeChange,
    autoCapability.optedIn,
    autocomplete.show,
    handleStop,
    mode,
    promptKeysRef,
    onDismissSideQuestion,
    composerRef,
    draftEmpty,
    onClearDraft,
    onDoubleEscape,
    jumpTurn,
    scrollToBottom,
    unstick
  ])
}

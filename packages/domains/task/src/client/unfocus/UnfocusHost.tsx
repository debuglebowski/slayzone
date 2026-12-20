import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTabStore } from '@slayzone/tabs-state'
import { useClientSettings } from '@slayzone/transport/client'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  isModalDialogOpen,
  matchesShortcut,
  useShortcutDisplay,
  useShortcutStore,
  useStableCallback
} from '@slayzone/ui'
import { somethingAbove } from '../keysAbove'
import { useTRPCClient } from '../trpc'
import { getSlayModeState, useSlayMode } from '../slay-mode/slayModeStore'
import { unfocusPage, type SlayModePageAction } from '../slay-mode/slayModePage'
import { Key, Rows, type Row } from '../slay-mode/SlayModeKeysDialog'
import { SlayModeTaskActions } from '../slay-mode/SlayModeTaskActions'
import { useSlayModeData, type SlayModeBoard } from '../slay-mode/useSlayModeData'
import { useSlayModeSettings } from '../slay-mode/useSlayModeSettings'
import { cycleTasks } from './cycleTasks'
import { isUnfocused, refocus, toggleUnfocus, useUnfocused } from './unfocusStore'

/** The keys of the task's actions: the same as Slay Mode's header. */
/** Back to Todo is Slay Mode's alone: no key, no button here. */
const UNFOCUS_OMITS: readonly SlayModePageAction[] = ['back-to-todo']

const ACTION_KEYS: Record<string, SlayModePageAction> = {
  h: 'snooze',
  b: 'block',
  d: 'done'
}

/** Keys that would edit or move the caret in a panel: none reaches one while unfocused. */
const SWALLOWED = new Set(['Backspace', 'Delete', 'Tab'])

/** The task of the active tab. */
function activeTaskId(): string | null {
  const { tabs, activeTabIndex } = useTabStore.getState()
  const tab = tabs[activeTabIndex]
  return tab?.type === 'task' ? tab.taskId : null
}

/**
 * Unfocus outside Slay Mode (the Unfocus key, ⇧Esc): focus out of every panel; single keys
 * act on the task the window shows — H snooze, B blocked, D done (its page's
 * own actions, `slayModePage.ts`), J / K the next / previous task waiting on you (Slay Mode's
 * queue when its lab is on, else every task waiting), ⏎ or the key again back where focus
 * was, ? the keys. A click anywhere, or focus taken by something else, ends it. While
 * Slay Mode is open its own keys hold the key. Mounted once per window, inside the
 * contexts a view's task page needs.
 */
export function UnfocusHost({ board }: { board: SlayModeBoard }): React.JSX.Element | null {
  const on = useUnfocused()

  // Off: only the key itself, ahead of the panels (a terminal or editor keeps no key from it).
  useEffect(() => {
    if (on) return
    const onKey = (e: KeyboardEvent): void => {
      if (getSlayModeState().open || somethingAbove(e) || isModalDialogOpen(e)) return
      const { isRecording, getKeys } = useShortcutStore.getState()
      if (isRecording || !matchesShortcut(e, getKeys('unfocus'))) return
      e.preventDefault()
      e.stopPropagation()
      toggleUnfocus()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [on])

  // Slay Mode opening takes the keys: unfocused ends, focus stays as Slay Mode sets it.
  const slayModeOpen = useSlayMode((s) => s.open)
  useEffect(() => {
    if (on && slayModeOpen) refocus(false)
  }, [on, slayModeOpen])

  return on ? <UnfocusBar board={board} /> : null
}

function UnfocusBar({ board }: { board: SlayModeBoard }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [keysOpen, setKeysOpen] = useState(false)
  const slayModeLab = !!useClientSettings()?.labs.slayMode
  const { settings } = useSlayModeSettings()
  const data = useSlayModeData(board, settings)
  // Slay Mode's order when you use it; else every task waiting on you, in board order.
  const waitingIds = (slayModeLab ? data.queue : data.waiting).map((w) => w.task.id)
  const shownId = useTabStore((s) => {
    const tab = s.tabs[s.activeTabIndex]
    return tab?.type === 'task' ? tab.taskId : null
  })
  const blocked =
    !!board.tasks.find((t) => t.id === shownId)?.is_blocked ||
    (!!shownId && !!board.blockedTaskIds?.has(shownId))
  const available = useSyncExternalStore(unfocusPage.subscribe, unfocusPage.available)
  const unfocusKeys = useShortcutDisplay('unfocus')

  // The bar holds focus: no panel has it, and no key reaches one. A browser view (its own
  // web contents) keeps the keyboard until the window's page takes it back.
  const trpcClient = useTRPCClient()
  useEffect(() => {
    const take = (): void => ref.current?.focus({ preventScroll: true })
    take()
    void trpcClient.app.window.focusRenderer
      .mutate()
      .catch(() => undefined)
      .then(() => requestAnimationFrame(take))
  }, [trpcClient])

  const go = useStableCallback((step: 1 | -1): void => {
    const id = cycleTasks(waitingIds, activeTaskId(), step)
    if (id) useTabStore.getState().openTask(id)
  })

  const onKey = useStableCallback((e: KeyboardEvent): void => {
    if (!isUnfocused() || somethingAbove(e) || isModalDialogOpen(e)) return
    const { isRecording, getKeys } = useShortcutStore.getState()
    if (isRecording) return
    const take = (act: () => void): void => {
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    if (matchesShortcut(e, getKeys('unfocus'))) return take(() => refocus(true))
    // The app's shortcuts (⌘…) work as ever.
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    const act: (() => void) | null =
      k in ACTION_KEYS
        ? () => unfocusPage.run(ACTION_KEYS[k])
        : k === 'j'
          ? () => go(1)
          : k === 'k'
            ? () => go(-1)
            : k === 'Enter'
              ? () => refocus(true)
              : k === '?'
                ? () => setKeysOpen(true)
                : null
    if (act) return take(act)
    // No other character, nor an edit, reaches a panel.
    if (e.key.length === 1 || SWALLOWED.has(e.key)) take(() => undefined)
  })

  useEffect(() => {
    // A click ends it (on the bar: its buttons); in a dialog or menu over it: theirs.
    const onPointer = (e: PointerEvent): void => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return
      if (somethingAbove()) return
      refocus(false)
    }
    // Focus taken by something else (a shortcut opening a field): its keys, not these.
    const onFocus = (e: FocusEvent): void => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return
      if (somethingAbove() || !(e.target instanceof HTMLElement)) return
      refocus(false)
    }
    window.addEventListener('keydown', onKey, { capture: true })
    window.addEventListener('pointerdown', onPointer, { capture: true })
    document.addEventListener('focusin', onFocus)
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true })
      window.removeEventListener('pointerdown', onPointer, { capture: true })
      document.removeEventListener('focusin', onFocus)
    }
  }, [onKey])

  return (
    <>
      <div
        ref={ref}
        tabIndex={-1}
        role="toolbar"
        aria-label="Unfocused: single keys act on the task"
        data-testid="unfocus-bar"
        className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-ring/55 bg-popover px-2 py-1.5 text-xs text-muted-foreground shadow-2xl outline-none"
      >
        <span className="pl-1 font-medium text-foreground">Unfocused</span>
        <SlayModeTaskActions
          available={available}
          blocked={blocked}
          onRun={(action) => unfocusPage.run(action)}
          omit={UNFOCUS_OMITS}
          full
          testIdPrefix="unfocus-action"
        />
        <span className="flex items-center gap-1">
          <Key k="J" />
          <Key k="K" /> next
        </span>
        <span className="flex items-center gap-1">
          <Key k="⏎" /> back
        </span>
        <span className="flex items-center gap-1 pr-1">
          <Key k="?" /> keys
        </span>
      </div>
      <UnfocusKeysDialog open={keysOpen} onOpenChange={setKeysOpen} unfocusKeys={unfocusKeys} />
    </>
  )
}

function UnfocusKeysDialog({
  open,
  onOpenChange,
  unfocusKeys
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  unfocusKeys: string | null
}): React.JSX.Element {
  const rows: Row[] = [
    { keys: ['H'], label: 'Snooze' },
    { keys: ['B'], label: 'Blocked on… (back once it clears)' },
    { keys: ['D'], label: 'Done' },
    { keys: ['J', 'K'], label: 'Next / previous task waiting on you' },
    { keys: unfocusKeys ? ['⏎', unfocusKeys] : ['⏎'], label: 'Back where you were' },
    { keys: ['?'], label: 'These shortcuts' }
  ]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="unfocus-keys" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Unfocused</DialogTitle>
          <DialogDescription>
            No panel has focus: single keys act on the task. A click anywhere ends it.
          </DialogDescription>
        </DialogHeader>
        <Rows title="Keys" rows={rows} />
      </DialogContent>
    </Dialog>
  )
}

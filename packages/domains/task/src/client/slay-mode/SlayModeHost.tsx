import { useEffect } from 'react'
import { useClientSettings } from '@slayzone/transport/client'
import { useShortcutAction } from '@slayzone/ui'
import { SlayModeView, type SlayModeViewProps } from './SlayModeView'
import { closeSlayMode, setSlayModeState, toggleSlayMode, useSlayMode } from './slayModeStore'
import { useSlayModeData, type SlayModeBoard } from './useSlayModeData'
import type { SlayModeTriageActions } from './SlayModeTriage'
import { useSlayModeSettings } from './useSlayModeSettings'
import { useRest } from './useRest'

/**
 * Slay Mode in a shell: mounted once, inside a `relative` container that it covers while
 * open (like Settings), and inside the contexts a view's task page needs. Offers Slay Mode
 * to the sidebar (its ⚡ footer button and badge) and binds its key (⇧⌘S). The badge's
 * count reads the open asks only while a ⚡ button shows or Slay Mode is open.
 */
interface SlayModeHostProps {
  board: SlayModeBoard
  /** The shell's rate limit bars, shown right of Slay Mode's title. */
  usage?: React.ReactNode
  /** What Triage mode (I) does on a task's hub; absent: no Triage mode. */
  triage?: SlayModeTriageActions
  /** The menu to switch space, in the Queue panel's header (`SlayModeViewProps`). */
  spaceMenu?: SlayModeViewProps['spaceMenu']
}

/**
 * Slay Mode is a labs feature (Settings › Labs): with its flag off nothing of it mounts
 * — no ⚡ (the sidebar sees it unavailable), no key, no queue reads — and an open
 * Slay Mode closes. Until this device's flags are read it waits: a launch that restores
 * an open Slay Mode keeps it open.
 */
export function SlayModeHost(props: SlayModeHostProps): React.JSX.Element | null {
  const enabled = useClientSettings()?.labs.slayMode
  useEffect(() => {
    if (enabled === false) closeSlayMode()
  }, [enabled])
  if (!enabled) return null
  return <SlayModeHostOn {...props} />
}

function SlayModeHostOn({
  board,
  usage,
  triage,
  spaceMenu
}: SlayModeHostProps): React.JSX.Element | null {
  const open = useSlayMode((s) => s.open)
  const buttonShown = useSlayMode((s) => s.buttons > 0)
  const { settings, loaded, update } = useSlayModeSettings()
  const rest = useRest({ open, rest: settings.rest })
  const data = useSlayModeData(board, settings, {
    controls: open || buttonShown,
    rest: rest.state
  })
  const count = data.queue.length

  useEffect(() => {
    setSlayModeState({ available: true })
    // Open or not stays as saved: a shell mounting the host again shows it as it was.
    return () => setSlayModeState({ available: false })
  }, [])
  useEffect(() => setSlayModeState({ queueCount: count }), [count])
  useShortcutAction('slay-mode', toggleSlayMode)

  // Shown on the user's settings, never the defaults first (a launch reopening it): the
  // spotlight, the layout and the queue's rules as they left them.
  if (!open || !loaded) return null
  return (
    <SlayModeView
      board={board}
      data={data}
      settings={settings}
      update={update}
      usage={usage}
      rest={rest}
      triage={triage}
      spaceMenu={spaceMenu}
    />
  )
}

import { useEffect } from 'react'
import { useClientSettings } from '@slayzone/transport/client'
import { useShortcutAction } from '@slayzone/ui'
import { SuperSlayView } from './SuperSlayView'
import { closeSuperSlay, setSuperSlayState, toggleSuperSlay, useSuperSlay } from './superSlayStore'
import { useSuperSlayData, type SuperSlayBoard } from './useSuperSlayData'
import type { SuperSlayTriageActions } from './SuperSlayTriage'
import { useSuperSlaySettings } from './useSuperSlaySettings'
import { useRest } from './useRest'

/**
 * SuperSlay in a shell: mounted once, inside a `relative` container that it covers while
 * open (like Settings), and inside the contexts a view's task page needs. Offers SuperSlay
 * to the sidebar (its ⚡ footer button and badge) and binds its key (⇧⌘S). The badge's
 * count reads the open asks only while a ⚡ button shows or SuperSlay is open.
 */
interface SuperSlayHostProps {
  board: SuperSlayBoard
  /** The shell's rate limit bars, shown right of SuperSlay's title. */
  usage?: React.ReactNode
  /** What Triage mode (I) does on a task's hub; absent: no Triage mode. */
  triage?: SuperSlayTriageActions
}

/**
 * SuperSlay is a labs feature (Settings › Labs): with its flag off nothing of it mounts
 * — no ⚡ (the sidebar sees it unavailable), no key, no queue reads — and an open
 * SuperSlay closes. Until this device's flags are read it waits: a launch that restores
 * an open SuperSlay keeps it open.
 */
export function SuperSlayHost(props: SuperSlayHostProps): React.JSX.Element | null {
  const enabled = useClientSettings()?.labs.superSlay
  useEffect(() => {
    if (enabled === false) closeSuperSlay()
  }, [enabled])
  if (!enabled) return null
  return <SuperSlayHostOn {...props} />
}

function SuperSlayHostOn({ board, usage, triage }: SuperSlayHostProps): React.JSX.Element | null {
  const open = useSuperSlay((s) => s.open)
  const buttonShown = useSuperSlay((s) => s.buttons > 0)
  const { settings, loaded, update } = useSuperSlaySettings()
  const rest = useRest({ open, rest: settings.rest })
  const data = useSuperSlayData(board, settings, {
    controls: open || buttonShown,
    rest: rest.state
  })
  const count = data.queue.length

  useEffect(() => {
    setSuperSlayState({ available: true })
    // Open or not stays as saved: a shell mounting the host again shows it as it was.
    return () => setSuperSlayState({ available: false })
  }, [])
  useEffect(() => setSuperSlayState({ queueCount: count }), [count])
  useShortcutAction('superslay', toggleSuperSlay)

  // Shown on the user's settings, never the defaults first (a launch reopening it): the
  // spotlight, the layout and the queue's rules as they left them.
  if (!open || !loaded) return null
  return (
    <SuperSlayView
      board={board}
      data={data}
      settings={settings}
      update={update}
      usage={usage}
      rest={rest}
      triage={triage}
    />
  )
}

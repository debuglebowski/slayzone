import { useEffect } from 'react'
import { useClientHostEvent } from '@slayzone/transport/client'
import { navigateBack, navigateForward, startNavHistory } from '@slayzone/tabs-state'

/** Mouse buttons 4 and 5 — `MouseEvent.button` 3 and 4. */
const MOUSE_BACK = 3
const MOUSE_FORWARD = 4

/**
 * This window's back/forward history: records where it goes, and steps it on the
 * mouse's back/forward buttons and a trackpad swipe (relayed by Electron main). The
 * keyboard shortcuts are in `useAppShortcuts`, the chevrons in the sidebar header.
 */
export function useNavHistoryInputs(): void {
  useEffect(() => startNavHistory(), [])

  useEffect(() => {
    const onMouseUp = (e: MouseEvent): void => {
      if (e.button === MOUSE_BACK) navigateBack()
      else if (e.button === MOUSE_FORWARD) navigateForward()
      else return
      e.preventDefault()
    }
    window.addEventListener('mouseup', onMouseUp)
    return () => window.removeEventListener('mouseup', onMouseUp)
  }, [])

  useClientHostEvent('navigate-back', navigateBack)
  useClientHostEvent('navigate-forward', navigateForward)
}

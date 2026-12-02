import { useEffect } from 'react'
import { useTabStore } from '@slayzone/tabs-state'

/**
 * Picks the block something asked the Spaces studio to show (`focusStudioBlock`, a Views
 * block's Edit…): as the studio opens, or at once when it already is — and uses the ask
 * up, so it is never picked twice.
 */
export function useStudioFocus(
  select: (selection: { kind: 'block'; spaceId: string; blockId: string }) => void
): void {
  const focus = useTabStore((s) => s.studioFocus)
  useEffect(() => {
    if (!focus) return
    useTabStore.getState().clearStudioFocus()
    select({ kind: 'block', ...focus })
  }, [focus, select])
}

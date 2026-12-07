import { AppWindow } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@slayzone/ui'
import { createPlaceStore, usePlace, TASK_TAB_PLACE, type Place, type PlaceState } from './places'

/**
 * Where a task's whole page (its layout: agent, terminals, browser, editor…) shows in
 * this window: its task tab, or a view's Portal panel. Its panels live once per window,
 * so only one place mounts the page; the others say where it is, with "Show here". Unlike
 * the agent (agentPlace.ts), a place does not take the page by coming on screen: moving
 * it remounts every panel, so it moves only when asked — "Show here", a Portal panel
 * pointed at the task, the Portal's "Open in its tab".
 */
export type TaskPagePlace = Place

export { TASK_TAB_PLACE }

const pages = createPlaceStore()

/** The place holding `taskId`'s page: null while no place is mounted. */
export const taskPageHolderOf = (taskId: string): TaskPagePlace | null => pages.holderOf(taskId)

/**
 * `placeId` takes `taskId`'s page: at once when it is mounted, else as it mounts (a
 * Portal just pointed at the task, a tab about to open).
 */
export const requestTaskPage = (taskId: string, placeId: string): void =>
  pages.request(taskId, placeId)

/** This place's view of `taskId`'s page (./places). */
export function useTaskPagePlace(taskId: string | null, place: TaskPagePlace): PlaceState {
  return usePlace(pages, taskId, place, false)
}

/**
 * A task's page held by another place in this window: where, and "Show here". `header`
 * goes above it (a Portal's task switcher).
 */
export function TaskPageElsewhere({
  where,
  take,
  header
}: {
  where: TaskPagePlace | null
  take: () => void
  header?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-full w-full flex-col" data-testid="task-page-elsewhere">
      {header}
      {/* Nothing registered yet (a beat while places mount): no text to flash. */}
      {where && (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <div className="max-w-sm space-y-3 text-center">
            <AppWindow className="mx-auto size-10 text-muted-foreground/60" />
            <div className="text-sm font-medium text-muted-foreground">Shown in {where.label}</div>
            <Button size="sm" variant="outline" data-testid="task-page-show-here" onClick={take}>
              Show here
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

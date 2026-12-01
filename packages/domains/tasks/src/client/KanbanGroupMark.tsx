import { Compass, CornerDownRight } from 'lucide-react'
import type { Column } from './kanban'

/**
 * The mark before a group the board made itself (a view's Tasks panel): an
 * orchestrator's compass (↳ when it is controlled by the group above), or the group's
 * colour (a project's).
 */
export function GroupMark({ column }: { column: Column }): React.JSX.Element | null {
  if (column.kind === 'orchestrator')
    return (
      <span className="flex shrink-0 items-center gap-0.5 text-agent-foreground">
        {(column.nesting ?? 0) > 0 && <CornerDownRight className="size-3.5" />}
        <Compass className="size-4" strokeWidth={2.5} />
      </span>
    )
  if (column.color)
    return (
      <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: column.color }} />
    )
  return null
}

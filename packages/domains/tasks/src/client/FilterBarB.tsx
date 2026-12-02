import type { Tag } from '@slayzone/tags/shared'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import { Kanban, LayoutList } from 'lucide-react'
import type { FilterState, GroupKey, ViewMode, ViewConfig } from './FilterState'
import { getViewConfig } from './FilterState'
import { BoardDisplayControls, BoardFilterControls } from './FilterBarParts'

interface FilterBarBProps {
  filter: FilterState
  onChange: (f: FilterState) => void
  tags: Tag[]
  columns?: ColumnConfig[] | null
  /** The board's project: whose people the assignee filter lists. */
  projectId?: string | null
}

const GROUP_OPTIONS: { value: GroupKey; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'priority', label: 'Priority' },
  { value: 'due_date', label: 'Due Date' }
]

const LIST_GROUP_OPTIONS: { value: GroupKey; label: string }[] = [
  { value: 'none', label: 'No groups' },
  { value: 'active', label: 'Activity' },
  ...GROUP_OPTIONS
]

const MODES: { value: ViewMode; icon: typeof Kanban; label: string }[] = [
  { value: 'list', icon: LayoutList, label: 'List' },
  { value: 'board', icon: Kanban, label: 'Board' }
]

/** The Home board's Filter and Display, over its per-project filter. */
export function FilterBarB({
  filter,
  onChange,
  tags,
  columns,
  projectId
}: FilterBarBProps): React.JSX.Element {
  const isList = filter.viewMode === 'list'
  const vc = getViewConfig(filter)

  /** Update the active view's config */
  const setVc = (updates: Partial<ViewConfig>) => {
    onChange({ ...filter, [filter.viewMode]: { ...vc, ...updates } })
  }

  return (
    <div className="flex items-center gap-1">
      <BoardFilterControls
        filters={filter}
        onChange={(patch) => onChange({ ...filter, ...patch })}
        tags={tags}
        projectId={projectId}
      />

      <div className="h-4 w-px bg-border" />

      <BoardDisplayControls
        modes={MODES}
        mode={filter.viewMode}
        onMode={(viewMode) => onChange({ ...filter, viewMode })}
        groupOptions={isList ? LIST_GROUP_OPTIONS : GROUP_OPTIONS}
        config={vc}
        onConfig={setVc}
        columns={columns}
        isList={isList}
      />
    </div>
  )
}

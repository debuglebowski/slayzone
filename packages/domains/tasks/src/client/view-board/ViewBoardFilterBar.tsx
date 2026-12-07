import { Kanban, LayoutList, Network } from 'lucide-react'
import type { Tag } from '@slayzone/tags/shared'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  BoardDisplayControls,
  BoardFilterControls,
  DisplaySection,
  FilterPill,
  FilterSection
} from '../FilterBarParts'
import {
  type BoardCardProperties,
  type BoardGroupKey,
  type BoardMode,
  GROUPS_BY_MODE,
  modeConfig,
  type ViewBoardState
} from './boardState'

const MODES: { value: BoardMode; icon: typeof Kanban; label: string }[] = [
  { value: 'list', icon: LayoutList, label: 'List' },
  { value: 'board', icon: Kanban, label: 'Board' },
  { value: 'map', icon: Network, label: 'Map' }
]

const GROUP_LABELS: { readonly [G in BoardGroupKey]: string } = {
  none: 'No groups',
  active: 'Activity',
  status: 'Status',
  priority: 'Priority',
  due_date: 'Due Date',
  project: 'Project',
  orchestrator: 'Orchestrator'
}

/** Card properties in the order the Display lists them. */
const CARD_PROPERTIES: { key: keyof BoardCardProperties; label: string }[] = [
  { key: 'priority', label: 'Priority' },
  { key: 'dueDate', label: 'Due date' },
  { key: 'estimate', label: 'Estimate' },
  { key: 'terminal', label: 'Agent' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'subtasks', label: 'Sub-tasks' },
  { key: 'tags', label: 'Tags' },
  { key: 'merge', label: 'Merge' },
  { key: 'linear', label: 'Linear' },
  { key: 'project', label: 'Project' },
  { key: 'asks', label: 'Asks' },
  { key: 'note', label: 'Latest note' },
  { key: 'progress', label: 'Progress' },
  { key: 'orchestrator', label: 'Orchestrator' }
]

/**
 * A view's Tasks panel Filter and Display (docs/plans/spaces-and-views.md): the Home
 * board's, plus a Project filter and grouping when the board spans projects, the Map
 * display, grouping by Orchestrator and the card properties reports feed.
 */
export function ViewBoardFilterBar({
  state,
  onChange,
  tags,
  projects,
  columns,
  projectId,
  idPrefix
}: {
  state: ViewBoardState
  onChange: (next: ViewBoardState) => void
  tags: Tag[]
  /** The projects the board spans; more than one offers the Project filter and grouping. */
  projects: ReadonlyArray<{ id: string; name: string; color: string }>
  columns: ColumnConfig[]
  /** The view's one project, if it has one (whose people the assignee filter lists). */
  projectId: string | null
  idPrefix: string
}): React.JSX.Element {
  const multiProject = projects.length > 1
  const vc = modeConfig(state)
  const groupOptions = GROUPS_BY_MODE[state.viewMode]
    .filter((g) => g !== 'project' || multiProject)
    .map((value) => ({ value, label: GROUP_LABELS[value] }))
  const selected = state.projectIds.filter((id) => projects.some((p) => p.id === id))
  const toggleProject = (id: string): void =>
    onChange({
      ...state,
      projectIds: selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]
    })
  return (
    <div className="flex items-center gap-1">
      <BoardFilterControls
        filters={state}
        onChange={(patch) => onChange({ ...state, ...patch })}
        tags={tags}
        projectId={projectId}
        extraCount={selected.length > 0 ? 1 : 0}
        onResetExtra={() => onChange({ ...state, projectIds: [] })}
        extraBefore={
          multiProject && (
            <FilterSection label="Project" testId="board-filter-project">
              <div className="flex max-w-96 flex-wrap gap-1.5">
                {projects.map((p) => (
                  <FilterPill
                    key={p.id}
                    testId={`board-filter-project-${p.id}`}
                    active={selected.includes(p.id)}
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                    onClick={() => toggleProject(p.id)}
                  >
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: p.color }}
                    />
                    {p.name}
                  </FilterPill>
                ))}
              </div>
            </FilterSection>
          )
        }
      />
      <div className="h-4 w-px bg-border" />
      <BoardDisplayControls
        modes={MODES}
        mode={state.viewMode}
        onMode={(viewMode) => onChange({ ...state, viewMode })}
        groupOptions={groupOptions}
        config={vc}
        onConfig={(patch) =>
          onChange({ ...state, [state.viewMode]: { ...vc, ...patch } } as ViewBoardState)
        }
        columns={columns}
        isList={state.viewMode !== 'board'}
        idPrefix={idPrefix}
        extra={
          <DisplaySection title="Card properties">
            <div className="flex flex-wrap gap-1.5">
              {CARD_PROPERTIES.filter((p) => p.key !== 'project' || multiProject).map((p) => (
                <FilterPill
                  key={p.key}
                  testId={`card-prop-${p.key}`}
                  active={state.cardProperties[p.key]}
                  onClick={() =>
                    onChange({
                      ...state,
                      cardProperties: {
                        ...state.cardProperties,
                        [p.key]: !state.cardProperties[p.key]
                      }
                    })
                  }
                >
                  {p.label}
                </FilterPill>
              ))}
            </div>
          </DisplaySection>
        }
      />
    </div>
  )
}

import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, Trash2 } from 'lucide-react'
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  MultiSelect
} from '@slayzone/ui'
import {
  BLOCK_NAMES,
  blockTitle,
  useTabStore,
  type BlockPatch,
  type HeadingBlock,
  type ProjectsBlock,
  type ProjectsLook,
  type ReviewsBlock,
  type ReviewsShow,
  type ReviewsStyle,
  type TriageBlock,
  type TriageStyle,
  type Space,
  type SpaceBlock,
  type TaskListDisplay,
  type TasksArrivals,
  type TasksBlock,
  type TasksGroupBy,
  type TasksGroupOrder,
  type TasksOrderBy,
  type TasksSubtasks,
  countConditions,
  type TreeDisplay,
  type TreeGroupBy,
  type ViewsBlock,
  type ViewsStyle
} from '@slayzone/tabs-state'
import { resolveColumns, type ColumnConfig, type Project } from '@slayzone/projects-contracts'
import type { SidebarViewContext } from '../views/types'
import { groupOrderSections } from '../views/taskLists'
import { AddCondition, ConditionBuilder, useConditionEditor } from './ConditionBuilder'
import { GroupOrderField } from './GroupOrderField'
import {
  ChoiceSelect,
  FULL_BLEED,
  GroupFields,
  IncludeFields,
  Line,
  OrderFields,
  PrioritySelect,
  RowFields,
  Section,
  Seg,
  StatusSelect,
  SwitchLine
} from './fields'

/**
 * A block's settings (the builder's popover): the block's frame (title, title row,
 * collapsible, when empty; folded), then what the block shows, in folding sections with
 * every control in one column; the footer moves, duplicates or removes the block. Every
 * change applies at once; the builder's undo takes it back.
 */
export function BlockSettings({
  space,
  block,
  data
}: {
  space: Space
  block: SpaceBlock
  /** The real sidebar's data: the projects and tags a Tasks block can filter by. */
  data: SidebarViewContext | null
}): React.JSX.Element {
  const st = useTabStore.getState
  const update = (patch: BlockPatch): void => st().updateBlock(space.id, block.id, patch)
  const index = space.blocks.findIndex((b) => b.id === block.id)
  let content: ReactNode = null
  switch (block.type) {
    case 'tasks':
      content = <TasksFields block={block} update={update} data={data} />
      break
    case 'projects':
      content = <ProjectsFields block={block} update={update} projects={data?.projects ?? []} />
      break
    case 'views':
      content = <ViewsFields block={block} update={update} />
      break
    case 'reviews':
      content = <ReviewsFields block={block} update={update} projects={data?.projects ?? []} />
      break
    case 'triage':
      content = <TriageFields block={block} update={update} projects={data?.projects ?? []} />
      break
    case 'heading':
      content = <HeadingFields block={block} update={update} />
      break
    case 'divider':
      content = <p className="text-xs text-muted-foreground">A thin line between blocks.</p>
      break
  }
  const framed = block.type !== 'heading' && block.type !== 'divider'
  return (
    <div className="space-y-4" data-testid="block-settings" data-block-type={block.type}>
      <div className={cn(FULL_BLEED, 'border-b border-border pb-4')}>
        <div className="text-sm font-semibold">{blockTitle(block)}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {BLOCK_NAMES[block.type]} block in {space.name}
        </div>
      </div>
      <div>
        {framed && <FrameSection block={block} update={update} />}
        {content}
      </div>
      <div className={cn(FULL_BLEED, 'flex items-center gap-0.5 border-t border-border pt-3')}>
        <span className="flex-1" />
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Move up"
          title="Move up"
          disabled={index <= 0}
          onClick={() => st().moveBlock(block.id, space.id, index - 1)}
        >
          <ArrowUp className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Move down"
          title="Move down"
          disabled={index >= space.blocks.length - 1}
          onClick={() => st().moveBlock(block.id, space.id, index + 2)}
        >
          <ArrowDown className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Duplicate"
          title="Duplicate"
          onClick={() => st().duplicateBlock(space.id, block.id)}
        >
          <Copy className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8 text-destructive hover:text-destructive"
          aria-label="Remove"
          title="Remove"
          onClick={() => st().removeBlock(space.id, block.id)}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
    </div>
  )
}

/** The block's frame — title, title row, collapsible, when empty — folded at the top. */
function FrameSection({
  block,
  update
}: {
  block: SpaceBlock
  update: (patch: BlockPatch) => void
}): React.JSX.Element {
  const defaultTitle = blockTitle({ ...block, title: null } as SpaceBlock)
  return (
    <Section
      title="Block"
      defaultOpen={false}
      summary={[
        block.title || defaultTitle,
        !block.showTitle && 'no title row',
        block.showTitle && block.collapsible && 'collapsible',
        block.hideWhenEmpty && 'hides when empty'
      ]
        .filter(Boolean)
        .join(' · ')}
    >
      <Line label="Title">
        <Input
          aria-label="Block title"
          value={block.title ?? ''}
          placeholder={defaultTitle}
          onChange={(e) => update({ title: e.target.value || null })}
          className="h-8 w-full text-xs"
        />
      </Line>
      <SwitchLine
        id={`${block.id}-title-row`}
        label="Title row"
        info="showTitle"
        checked={block.showTitle}
        onChange={(showTitle) => update({ showTitle })}
      />
      {block.showTitle && (
        <SwitchLine
          id={`${block.id}-collapsible`}
          label="Collapsible"
          info="collapsible"
          checked={block.collapsible}
          onChange={(collapsible) => update({ collapsible, collapsed: false })}
        />
      )}
      <SwitchLine
        id={`${block.id}-hide-empty`}
        label="Hide when empty"
        info="hideWhenEmpty"
        checked={block.hideWhenEmpty}
        onChange={(hideWhenEmpty) => update({ hideWhenEmpty })}
      />
    </Section>
  )
}

const ARRIVALS: ReadonlyArray<readonly [TasksArrivals, string]> = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['in-place', 'Its spot in the order']
]
const GROUPS: ReadonlyArray<readonly [TasksGroupBy, string]> = [
  ['none', 'None'],
  ['status', 'Status'],
  ['agent', 'Agent'],
  ['project', 'Project'],
  ['priority', 'Priority'],
  ['recent', 'Day']
]
const SUBTASKS: ReadonlyArray<readonly [TasksSubtasks, string]> = [
  ['none', 'None'],
  ['matching', 'Matching the conditions'],
  ['undone', 'Not done'],
  ['all', 'All']
]
const TASK_ORDERS: ReadonlyArray<readonly [TasksOrderBy, string]> = [
  ['manual', 'Manual'],
  ['waiting', 'Waiting since'],
  ['pinned', 'Pin order'],
  ['tab', 'Tab order'],
  ['priority', 'Priority'],
  ['due_date', 'Due date'],
  ['title', 'Title'],
  ['created', 'Created'],
  ['last_interaction', 'Last interaction']
]
const LIMITS = [0, 3, 5, 10, 20]
const limitLabel = (n: number): string => (n === 0 ? 'All tasks' : `${n} tasks`)
const labelOf = <T extends string>(list: ReadonlyArray<readonly [T, string]>, v: T): string =>
  list.find(([k]) => k === v)?.[1] ?? v

/** Row details a Tasks block can show (its own, then the tree's). */
const ROW_DETAIL_KEYS = [
  'treeShowStatus',
  'treeShowPriority',
  'treeShowWorktree',
  'treeShowComputer',
  'treeShowTags',
  'treeShowBlockedBadge'
] as const

function TasksFields({
  block,
  update,
  data
}: {
  block: TasksBlock
  update: (patch: BlockPatch) => void
  data: SidebarViewContext | null
}): React.JSX.Element {
  const c = block.config
  const set = (config: Partial<TasksBlock['config']>): void => update({ config })
  const setDisplay = (display: Partial<TaskListDisplay>): void => update({ config: { display } })
  const editor = useConditionEditor(c.conditions, (conditions) => set({ conditions }), {
    projects: data?.projects ?? [],
    tags: data?.tags ?? []
  })
  const count = countConditions(c.conditions)
  const byDay = c.groupBy === 'recent'
  const limits = LIMITS.includes(c.limit) ? LIMITS : [...LIMITS, c.limit].sort((a, b) => a - b)
  const details =
    [c.statusLine, c.reason, c.time].filter(Boolean).length +
    ROW_DETAIL_KEYS.filter((k) => c.display[k]).length
  return (
    <>
      <Section
        title="Show tasks where"
        info="conditions"
        summary={count === 0 ? 'Every task' : `${count} condition${count === 1 ? '' : 's'}`}
        action={c.conditions.items.length > 0 && <AddCondition editor={editor} />}
      >
        <ConditionBuilder editor={editor} />
      </Section>
      <Section
        title="Sub-tasks"
        summary={[
          labelOf(SUBTASKS, c.subtasks),
          c.subtasks !== 'none' && c.nestSubtasks && 'indented'
        ]
          .filter(Boolean)
          .join(' · ')}
      >
        <Line label="Show sub-tasks" info="subtasks">
          <ChoiceSelect<TasksSubtasks>
            label="Show sub-tasks"
            value={c.subtasks}
            options={SUBTASKS}
            onChange={(subtasks) => set({ subtasks })}
          />
        </Line>
        {c.subtasks !== 'none' && (
          <SwitchLine
            id={`${block.id}-nest-subtasks`}
            label="Indent under their parent"
            info="nest"
            checked={c.nestSubtasks}
            onChange={(nestSubtasks) => set({ nestSubtasks })}
          />
        )}
      </Section>
      <Section title="Grouping" summary={labelOf(GROUPS, c.groupBy)}>
        <Line label="Group by" info="groupBy">
          <ChoiceSelect<TasksGroupBy>
            label="Group by"
            value={c.groupBy}
            options={GROUPS}
            onChange={(groupBy) => set({ groupBy })}
          />
        </Line>
        <TasksGroupOrder config={c} data={data} onChange={(groupOrder) => set({ groupOrder })} />
        <GroupFields
          display={c.display}
          onChange={setDisplay}
          idPrefix={block.id}
          emptyGroups={c.groupBy === 'status' || c.groupBy === 'priority'}
        />
      </Section>
      <Section
        title="Order"
        summary={
          byDay
            ? limitLabel(c.limit)
            : `${labelOf(TASK_ORDERS, c.sort)} · ${c.sortDir === 'asc' ? 'Ascending' : 'Descending'}`
        }
      >
        {!byDay && (
          <OrderFields<TasksOrderBy>
            label="Order by"
            info="sort"
            orderBy={c.sort}
            orderDir={c.sortDir}
            options={TASK_ORDERS}
            onChange={(sort, sortDir) => set({ sort, sortDir })}
          />
        )}
        {!byDay && c.sort === 'manual' && (
          <Line label="New tasks go to" info="arrivals">
            <ChoiceSelect<TasksArrivals>
              label="New tasks go to"
              value={c.arrivals}
              options={ARRIVALS}
              onChange={(arrivals) => set({ arrivals })}
            />
          </Line>
        )}
        <Line label="Show at most" info="limit">
          <ChoiceSelect<string>
            label="Show at most"
            value={String(c.limit)}
            options={limits.map((n) => [String(n), limitLabel(n)] as const)}
            onChange={(v) => set({ limit: Number(v) })}
          />
        </Line>
      </Section>
      <Section
        title="Rows"
        summary={[
          details === 0 ? 'No details' : `${details} detail${details === 1 ? '' : 's'}`,
          c.display.treeCrossOutDone && 'strike through'
        ]
          .filter(Boolean)
          .join(' · ')}
      >
        <RowFields
          display={c.display}
          onChange={setDisplay}
          idPrefix={block.id}
          extra={{
            flags: [
              {
                key: 'statusLine',
                label: 'Status line',
                aria: 'Show status line',
                on: c.statusLine
              },
              { key: 'reason', label: 'Reason', aria: 'Show reason', on: c.reason },
              { key: 'time', label: 'Time', aria: 'Show time', on: c.time }
            ],
            onChange: (next) => set(next)
          }}
        />
      </Section>
    </>
  )
}

/**
 * The block's group order for its grouping, when there is more than one group to order
 * (an ungrouped block has one until a group splits off).
 */
function TasksGroupOrder({
  config,
  data,
  onChange
}: {
  config: TasksBlock['config']
  data: SidebarViewContext | null
  onChange: (groupOrder: TasksGroupOrder) => void
}): React.JSX.Element | null {
  const sections = groupOrderSections(config, {
    projects: [...(data?.projects ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    statuses: workflowStatuses(data?.columnsByProjectId)
  })
  if (sections.length < 2) return null
  const { groupBy, groupOrder } = config
  return (
    <GroupOrderField
      sections={sections}
      custom={(groupOrder[groupBy]?.length ?? 0) > 0}
      onChange={(order) => onChange(withGroupOrder(groupOrder, groupBy, order))}
    />
  )
}

/** `groupOrder` with `groupBy`'s order set to `order`, or taken out (null: its own order). */
function withGroupOrder(
  groupOrder: TasksGroupOrder,
  groupBy: TasksGroupBy,
  order: string[] | null
): TasksGroupOrder {
  const out = { ...groupOrder }
  if (order) out[groupBy] = order
  else delete out[groupBy]
  return out
}

/** Every project's workflow statuses: the default workflow's first, then the custom ones. */
function workflowStatuses(
  columnsByProjectId: ReadonlyMap<string, ColumnConfig[] | null> | undefined
): string[] {
  const out = new Set(resolveColumns(null).map((c) => c.id))
  for (const columns of columnsByProjectId?.values() ?? [])
    for (const c of resolveColumns(columns)) out.add(c.id)
  return [...out]
}

/** A Projects block's settings; also the footer's View settings while spaces are off. */
export function ProjectsFields({
  block,
  update,
  projects
}: {
  block: ProjectsBlock
  update: (patch: BlockPatch) => void
  /** Every project, for picking which ones the block shows. */
  projects: readonly Project[]
}): React.JSX.Element {
  const c = block.config
  const d = c.display
  const set = (config: Partial<ProjectsBlock['config']>): void => update({ config })
  const setDisplay = (display: Partial<TreeDisplay>): void => update({ config: { display } })
  const projectMode = Array.isArray(c.projects) ? 'pick' : c.projects
  const picked = Array.isArray(c.projects) ? c.projects : []
  return (
    <>
      <Section title="Appearance">
        <Line label="Look">
          <Seg<ProjectsLook>
            fill
            label="Look"
            value={c.look}
            onChange={(look) => set({ look })}
            options={[
              ['cards', 'Cards'],
              ['flat', 'Flat'],
              ['dense', 'Dense']
            ]}
          />
        </Line>
        <Line label="Which projects">
          <Seg<'active' | 'all' | 'pick'>
            fill
            label="Which projects"
            value={projectMode}
            onChange={(v) => set({ projects: v === 'pick' ? picked : v })}
            options={[
              ['active', 'Active & starred'],
              ['all', 'All'],
              ['pick', 'Pick…']
            ]}
          />
        </Line>
        {projectMode === 'pick' && (
          <Line label="Only these projects">
            <MultiSelect
              className="w-full max-w-none"
              label="Only these projects"
              value={picked}
              onChange={(next) => set({ projects: next })}
              options={projectOptions(projects)}
            />
          </Line>
        )}
      </Section>
      <Section title="Folders">
        <Line
          label={c.folders.length === 1 ? '1 folder' : `${c.folders.length} folders`}
          hint="This block's own: drop a project on another to make one"
        >
          <CopyFoldersFrom
            block={block}
            onCopy={(source) =>
              set({
                folders: source.folders.map((f) => ({ ...f, projectIds: [...f.projectIds] })),
                order: [...source.order]
              })
            }
          />
        </Line>
      </Section>
      <Section title="Tasks shown">
        <Line label="Status" hint="Pinned tasks and active sessions show regardless of status">
          <StatusSelect
            emptyLabel="None"
            value={d.treeStatusFilter}
            onChange={(treeStatusFilter) => setDisplay({ treeStatusFilter })}
          />
        </Line>
        <Line label="Priority" hint="None = any">
          <PrioritySelect
            value={d.treePriorityFilter}
            onChange={(treePriorityFilter) => setDisplay({ treePriorityFilter })}
          />
        </Line>
        <IncludeFields display={d} onChange={setDisplay} idPrefix={block.id} />
      </Section>
      <Section title="Grouping & order">
        <Line label="Group by" hint="How root tasks are bucketed in each project">
          <Seg<TreeGroupBy>
            fill
            label="Group by"
            value={d.treeGroupBy}
            onChange={(treeGroupBy) => setDisplay({ treeGroupBy })}
            options={[
              ['status', 'Status'],
              ['priority', 'Priority'],
              ['none', 'None']
            ]}
          />
        </Line>
        <OrderFields
          label="Order by"
          hint="Row order within each group"
          orderBy={d.treeOrderBy}
          orderDir={d.treeOrderDir}
          onChange={(treeOrderBy, treeOrderDir) => setDisplay({ treeOrderBy, treeOrderDir })}
        />
        <GroupFields display={d} onChange={setDisplay} idPrefix={block.id} />
      </Section>
      <Section title="Rows">
        <RowFields display={d} onChange={setDisplay} idPrefix={block.id} />
      </Section>
    </>
  )
}

function ViewsFields({
  block,
  update
}: {
  block: ViewsBlock
  update: (patch: BlockPatch) => void
}): React.JSX.Element {
  const views = useTabStore((s) => s.views)
  const picked = block.config.viewIds
  return (
    <Section title="Views">
      <Line label="Style">
        <Seg<ViewsStyle>
          fill
          label="Style"
          value={block.config.style}
          onChange={(style) => update({ config: { style } })}
          options={[
            ['list', 'List'],
            ['cards', 'Cards'],
            ['chips', 'Chips'],
            ['tabs', 'Tabs']
          ]}
        />
      </Line>
      <Line label="Which views" hint="None picked = every view">
        <MultiSelect
          className="w-full max-w-none"
          label="Views"
          emptyLabel={picked === null ? 'All views' : 'None'}
          value={picked ?? []}
          onChange={(next) => update({ config: { viewIds: next.length > 0 ? next : null } })}
          options={views.map((v) => ({ value: v.id, label: v.name, ariaLabel: `View ${v.name}` }))}
        />
      </Line>
      <SwitchLine
        id={`${block.id}-counts`}
        label="Show counts"
        hint="Each view's sidebar badge (set in Configure view)"
        checked={block.config.counts}
        onChange={(counts) => update({ config: { counts } })}
      />
      <SwitchLine
        id={`${block.id}-card`}
        label="Card"
        hint="Framed in a card, like the project cards"
        checked={block.config.card}
        onChange={(card) => update({ config: { card } })}
      />
    </Section>
  )
}

const REVIEW_LIMITS = [
  ['3', '3'],
  ['5', '5'],
  ['10', '10']
] as const

function ReviewsFields({
  block,
  update,
  projects
}: {
  block: ReviewsBlock
  update: (patch: BlockPatch) => void
  projects: readonly Project[]
}): React.JSX.Element {
  const c = block.config
  const set = (config: Partial<ReviewsBlock['config']>): void => update({ config })
  const picked = c.projectIds ?? []
  return (
    <Section title="Pull requests">
      <Line label="Style">
        <Seg<ReviewsStyle>
          fill
          label="Style"
          value={c.style}
          onChange={(style) => set({ style })}
          options={[
            ['list', 'List'],
            ['row', 'One row']
          ]}
        />
      </Line>
      <Line label="Show" hint="Needs me: review requests and PRs returned to you">
        <Seg<ReviewsShow>
          fill
          label="Show"
          value={c.show}
          onChange={(show) => set({ show })}
          options={[
            ['needs', 'Needs me'],
            ['all', 'All my PRs']
          ]}
        />
      </Line>
      <Line label="Projects">
        <ChoiceSelect<'all' | 'pick'>
          label="Projects"
          value={c.projectIds === null ? 'all' : 'pick'}
          onChange={(v) => set({ projectIds: v === 'pick' ? picked : null })}
          options={[
            ['all', 'All'],
            ['pick', 'Pick…']
          ]}
        />
      </Line>
      {c.projectIds !== null && (
        <Line label="Only these projects">
          <MultiSelect
            className="w-full max-w-none"
            label="Only these projects"
            value={picked}
            onChange={(projectIds) => set({ projectIds })}
            options={projectOptions(projects)}
          />
        </Line>
      )}
      {c.style === 'list' && (
        <Line label="Show at most">
          <Seg<string>
            fill
            label="Show at most"
            value={String(c.limit)}
            options={REVIEW_LIMITS}
            onChange={(v) => set({ limit: Number(v) })}
          />
        </Line>
      )}
    </Section>
  )
}

function TriageFields({
  block,
  update,
  projects
}: {
  block: TriageBlock
  update: (patch: BlockPatch) => void
  projects: readonly Project[]
}): React.JSX.Element {
  const c = block.config
  const set = (config: Partial<TriageBlock['config']>): void => update({ config })
  const picked = c.projectIds ?? []
  return (
    <Section title="Triage">
      <Line label="Style">
        <Seg<TriageStyle>
          fill
          label="Style"
          value={c.style}
          onChange={(style) => set({ style })}
          options={[
            ['list', 'List'],
            ['row', 'One row']
          ]}
        />
      </Line>
      <Line label="Projects">
        <ChoiceSelect<'all' | 'pick'>
          label="Projects"
          value={c.projectIds === null ? 'all' : 'pick'}
          onChange={(v) => set({ projectIds: v === 'pick' ? picked : null })}
          options={[
            ['all', 'All'],
            ['pick', 'Pick…']
          ]}
        />
      </Line>
      {c.projectIds !== null && (
        <Line label="Only these projects">
          <MultiSelect
            className="w-full max-w-none"
            label="Only these projects"
            value={picked}
            onChange={(projectIds) => set({ projectIds })}
            options={projectOptions(projects)}
          />
        </Line>
      )}
      {c.style === 'list' && (
        <Line label="Show at most">
          <Seg<string>
            fill
            label="Show at most"
            value={String(c.limit)}
            options={REVIEW_LIMITS}
            onChange={(v) => set({ limit: Number(v) })}
          />
        </Line>
      )}
    </Section>
  )
}

function HeadingFields({
  block,
  update
}: {
  block: HeadingBlock
  update: (patch: BlockPatch) => void
}): React.JSX.Element {
  return (
    <Section title="Heading">
      <Line label="Text">
        <Input
          aria-label="Heading text"
          value={block.config.text}
          onChange={(e) => update({ config: { text: e.target.value } })}
          className="h-8 w-full text-xs"
        />
      </Line>
    </Section>
  )
}

/** Projects as picker options, A–Z by name. */
function projectOptions(projects: readonly Project[]) {
  return [...projects]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    .map((p) => ({
      value: p.id,
      label: p.name,
      ariaLabel: `Project ${p.name}`,
      icon: <Dot color={p.color} />
    }))
}

/** A project's or tag's colour, as a dot. */
function Dot({ color }: { color: string }): React.JSX.Element {
  return <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: color }} />
}

/**
 * "Copy from…": every other Projects block with folders (each space's, and the plain
 * tree's while spaces are off), named by its space. Copying replaces this block's
 * folders and order with a copy of the other's; the two stay separate after.
 */
function CopyFoldersFrom({
  block,
  onCopy
}: {
  block: ProjectsBlock
  onCopy: (source: ProjectsBlock['config']) => void
}): React.JSX.Element {
  const spaces = useTabStore((s) => s.spaces)
  const classic = useTabStore((s) => s.classicSpace)
  const spacesEnabled = useTabStore((s) => s.spacesEnabled)
  const sources = [...spaces, ...(spacesEnabled ? [] : [classic])].flatMap((space) => {
    const blocks = space.blocks.filter((b): b is ProjectsBlock => b.type === 'projects')
    return blocks
      .filter((b) => b.id !== block.id && b.config.folders.length > 0)
      .map((b) => ({
        block: b,
        label:
          space.id === classic.id
            ? 'The plain tree'
            : blocks.length > 1
              ? `${space.name} · ${blockTitle(b)}`
              : space.name
      }))
  })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="w-full text-xs"
          disabled={sources.length === 0}
          title={sources.length === 0 ? 'No other Projects block has folders' : undefined}
        >
          {block.config.folders.length > 0 ? 'Replace with folders from…' : 'Copy folders from…'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {sources.map((s) => (
          <DropdownMenuItem key={s.block.id} onSelect={() => onCopy(s.block.config)}>
            {s.label}
            <span className="ml-auto pl-3 text-xs text-muted-foreground">
              {s.block.config.folders.length}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, PanelTop, Trash2 } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  MultiSelect,
  Popover,
  PopoverContent,
  PopoverTrigger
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
  type TasksShow,
  type TreeDisplay,
  type TreeGroupBy,
  type ViewsBlock,
  type ViewsStyle
} from '@slayzone/tabs-state'
import { resolveColumns, type ColumnConfig, type Project } from '@slayzone/projects-contracts'
import type { SidebarViewContext } from '../views/types'
import { groupOrderSections, showsWaitingTime } from '../views/taskLists'
import { GroupOrderField } from './GroupOrderField'
import {
  ChoiceSelect,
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
 * A block's settings (the builder's popover): what the block shows, in titled sections
 * with every control in one column; the footer holds the block's frame ("Block…": title,
 * title row, collapsible, when empty) and Move / Duplicate / Remove. Every change
 * applies at once; the builder's undo takes it back.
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
    <div className="space-y-3" data-testid="block-settings" data-block-type={block.type}>
      <div>
        <div className="text-sm font-semibold">{blockTitle(block)}</div>
        <div className="text-xs text-muted-foreground">
          {BLOCK_NAMES[block.type]} block in {space.name}
        </div>
      </div>
      <div className="space-y-3">{content}</div>
      <div className="flex items-center gap-0.5 border-t border-border pt-2">
        {framed && <FrameSettings block={block} update={update} />}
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

/** The block's frame — title, title row, collapsible, when empty — behind "Block…". */
function FrameSettings({
  block,
  update
}: {
  block: SpaceBlock
  update: (patch: BlockPatch) => void
}): React.JSX.Element {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-xs">
          <PanelTop className="size-4" />
          Block…
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-[400px] p-3"
        data-testid="block-frame-settings"
      >
        <Section title="Block">
          <Line label="Title">
            <Input
              aria-label="Block title"
              value={block.title ?? ''}
              placeholder={blockTitle({ ...block, title: null } as SpaceBlock)}
              onChange={(e) => update({ title: e.target.value || null })}
              className="h-8 w-full text-xs"
            />
          </Line>
          <SwitchLine
            id={`${block.id}-title-row`}
            label="Title row"
            checked={block.showTitle}
            onChange={(showTitle) => update({ showTitle })}
          />
          <SwitchLine
            id={`${block.id}-collapsible`}
            label="Collapsible"
            hint="The title row folds the block"
            checked={block.collapsible}
            onChange={(collapsible) => update({ collapsible, collapsed: false })}
          />
          <SwitchLine
            id={`${block.id}-hide-empty`}
            label="Hide when empty"
            checked={block.hideWhenEmpty}
            onChange={(hideWhenEmpty) => update({ hideWhenEmpty })}
          />
        </Section>
      </PopoverContent>
    </Popover>
  )
}

const SHOWS: ReadonlyArray<readonly [TasksShow, string]> = [
  ['all', 'All'],
  ['needs', 'Needs me'],
  ['running', 'Running'],
  ['pinned', 'Pinned'],
  ['open', 'Open tabs']
]
const ARRIVALS: ReadonlyArray<readonly [TasksArrivals, string]> = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['in-place', 'In place']
]
const GROUPS: ReadonlyArray<readonly [TasksGroupBy, string]> = [
  ['none', 'None'],
  ['status', 'Status'],
  ['agent', 'Agent'],
  ['project', 'Project'],
  ['priority', 'Priority'],
  ['recent', 'Day']
]
const LIMITS: ReadonlyArray<readonly [string, string]> = [
  ['0', 'All'],
  ['3', '3'],
  ['5', '5'],
  ['10', '10'],
  ['20', '20']
]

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
  const projectMode = Array.isArray(c.projects) ? 'pick' : c.projects
  const picked = Array.isArray(c.projects) ? c.projects : []
  const tags = data?.tags ?? []
  return (
    <>
      <Section title="Tasks shown">
        <Line label="Show">
          <ChoiceSelect<TasksShow>
            label="Show"
            value={c.show}
            options={SHOWS}
            onChange={(show) => set({ show })}
          />
        </Line>
        <Line label="Projects">
          <ChoiceSelect<'all' | 'active' | 'pick'>
            label="Projects"
            value={projectMode}
            onChange={(v) => set({ projects: v === 'pick' ? picked : v })}
            options={[
              ['all', 'All'],
              ['active', 'Active & starred'],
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
              onChange={(projects) => set({ projects })}
              options={projectOptions(data?.projects ?? [])}
            />
          </Line>
        )}
        <Line label="Status" hint="None = any">
          <StatusSelect value={c.status} onChange={(status) => set({ status })} />
        </Line>
        <Line label="Priority" hint="None = any">
          <PrioritySelect value={c.priority} onChange={(priority) => set({ priority })} />
        </Line>
        <Line label="Tags" hint="None = any">
          {tags.length === 0 ? (
            <span className="text-xs text-muted-foreground">No tags yet</span>
          ) : (
            <MultiSelect
              className="w-full max-w-none"
              label="Tags"
              emptyLabel="Any"
              value={c.tagIds}
              onChange={(tagIds) => set({ tagIds })}
              options={tags.map((tag) => ({
                value: tag.id,
                label: tag.name,
                ariaLabel: `Tag ${tag.name}`,
                icon: <Dot color={tag.color} />
              }))}
            />
          )}
        </Line>
        {c.show === 'all' && (
          <IncludeFields display={c.display} onChange={setDisplay} idPrefix={block.id} />
        )}
      </Section>
      <Section title="Grouping & order">
        <Line label="Group by">
          <ChoiceSelect<TasksGroupBy>
            label="Group by"
            value={c.groupBy}
            options={GROUPS}
            onChange={(groupBy) => set({ groupBy })}
          />
        </Line>
        {c.groupBy !== 'recent' && (
          <OrderFields
            label="Order by"
            hint="Manual: the tree's order, pinned by pin order, open tabs in tab order"
            orderBy={c.sort}
            orderDir={c.sortDir}
            onChange={(sort, sortDir) => set({ sort, sortDir })}
          />
        )}
        {c.groupBy !== 'recent' &&
          c.sort === 'manual' &&
          c.show !== 'pinned' &&
          c.show !== 'open' && (
            <Line
              label="New arrivals"
              hint="Tasks entering the list or a section; Needs you and Idle by when they started waiting"
            >
              <Seg<TasksArrivals>
                fill
                label="New arrivals"
                value={c.arrivals}
                options={ARRIVALS}
                onChange={(arrivals) => set({ arrivals })}
              />
            </Line>
          )}
        <Line label="Show at most">
          <Seg<string>
            fill
            label="Show at most"
            value={String(c.limit)}
            options={LIMITS}
            onChange={(v) => set({ limit: Number(v) })}
          />
        </Line>
        <GroupFields
          display={c.display}
          onChange={setDisplay}
          idPrefix={block.id}
          emptyGroups={c.groupBy === 'status' || c.groupBy === 'priority'}
        />
        <TasksGroupOrder config={c} data={data} onChange={(groupOrder) => set({ groupOrder })} />
      </Section>
      <Section title="Rows">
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
              ...(showsWaitingTime({ ...c, waitingTime: true })
                ? [
                    {
                      key: 'waitingTime',
                      label: 'Waiting time',
                      aria: 'Show waiting time',
                      on: c.waitingTime
                    }
                  ]
                : [])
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

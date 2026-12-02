import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, Trash2 } from 'lucide-react'
import { Button, Input } from '@slayzone/ui'
import {
  BLOCK_NAMES,
  blockTitle,
  useTabStore,
  type BlockPatch,
  type HeadingBlock,
  type ProjectsBlock,
  type ProjectsLook,
  type Space,
  type SpaceBlock,
  type TaskListDisplay,
  type TasksBlock,
  type TasksGroupBy,
  type TasksShow,
  type TreeDisplay,
  type TreeGroupBy,
  type ViewsBlock,
  type ViewsStyle
} from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../views/types'
import {
  Chip,
  Column,
  GroupFields,
  IncludeFields,
  Line,
  OrderFields,
  PriorityChips,
  RowFields,
  Seg,
  StatusChips,
  toggled
} from './fields'
import { RowPreview } from './RowPreview'

/**
 * A block's settings (the builder's popover): what the block shows, then its frame —
 * title, title row, collapsible, when empty — and Move / Duplicate / Remove. Every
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
      content = <ProjectsFields block={block} update={update} />
      break
    case 'views':
      content = <ViewsFields block={block} update={update} />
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
      <div>
        <div className="text-sm font-semibold">{blockTitle(block)}</div>
        <div className="text-xs text-muted-foreground">
          {BLOCK_NAMES[block.type]} · in {space.name}
        </div>
      </div>
      <Section title="Content">{content}</Section>
      {framed && (
        <Section title="Block">
          <Line label="Title">
            <Input
              aria-label="Block title"
              value={block.title ?? ''}
              placeholder={blockTitle({ ...block, title: null } as SpaceBlock)}
              onChange={(e) => update({ title: e.target.value || null })}
              className="h-7 w-44 text-xs"
            />
          </Line>
          <Line label="Title row">
            <Seg<'show' | 'hide'>
              label="Title row"
              value={block.showTitle ? 'show' : 'hide'}
              onChange={(v) => update({ showTitle: v === 'show' })}
              options={[
                ['show', 'Show'],
                ['hide', 'Hide']
              ]}
            />
          </Line>
          <Line label="Collapsible" hint="The title row folds the block">
            <Seg<'yes' | 'no'>
              label="Collapsible"
              value={block.collapsible ? 'yes' : 'no'}
              onChange={(v) => update({ collapsible: v === 'yes', collapsed: false })}
              options={[
                ['yes', 'Yes'],
                ['no', 'No']
              ]}
            />
          </Line>
          <Line label="When empty">
            <Seg<'hide' | 'keep'>
              label="When empty"
              value={block.hideWhenEmpty ? 'hide' : 'keep'}
              onChange={(v) => update({ hideWhenEmpty: v === 'hide' })}
              options={[
                ['hide', 'Hide block'],
                ['keep', 'Keep']
              ]}
            />
          </Line>
        </Section>
      )}
      <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
        <Button
          size="sm"
          variant="ghost"
          aria-label="Move up"
          disabled={index <= 0}
          onClick={() => st().moveBlock(block.id, space.id, index - 1)}
        >
          <ArrowUp className="size-4" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Move down"
          disabled={index >= space.blocks.length - 1}
          onClick={() => st().moveBlock(block.id, space.id, index + 2)}
        >
          <ArrowDown className="size-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => st().duplicateBlock(space.id, block.id)}>
          <Copy className="size-4" />
          Duplicate
        </Button>
        <span className="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive hover:text-destructive"
          onClick={() => st().removeBlock(space.id, block.id)}
        >
          <Trash2 className="size-4" />
          Remove
        </Button>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <section className="space-y-3">
      <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  )
}

const SHOWS: ReadonlyArray<readonly [TasksShow, string]> = [
  ['all', 'All'],
  ['needs', 'Needs me'],
  ['running', 'Running'],
  ['pinned', 'Pinned'],
  ['open', 'Open tabs']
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
    <div className="space-y-4">
      <Line label="Show">
        <Seg<TasksShow>
          label="Show"
          value={c.show}
          options={SHOWS}
          onChange={(show) => set({ show })}
        />
      </Line>
      <Line label="Group by">
        <Seg<TasksGroupBy>
          label="Group by"
          value={c.groupBy}
          options={GROUPS}
          onChange={(groupBy) => set({ groupBy })}
        />
      </Line>
      {c.groupBy !== 'recent' && (
        <OrderFields
          label="Order by"
          hint="Manual: what needs you longest first, open tabs in tab order"
          orderBy={c.sort}
          orderDir={c.sortDir}
          onChange={(sort, sortDir) => set({ sort, sortDir })}
        />
      )}
      <Line label="Show at most">
        <Seg<string>
          label="Show at most"
          value={String(c.limit)}
          options={LIMITS}
          onChange={(v) => set({ limit: Number(v) })}
        />
      </Line>
      <Column label="Status" hint="None = any">
        <StatusChips value={c.status} onChange={(status) => set({ status })} />
      </Column>
      <Column label="Priority" hint="None = any">
        <PriorityChips value={c.priority} onChange={(priority) => set({ priority })} />
      </Column>
      <Column label="Tags" hint="None = any">
        {tags.length === 0 ? (
          <span className="text-xs text-muted-foreground">No tags yet</span>
        ) : (
          tags.map((tag) => (
            <Chip
              key={tag.id}
              label={tag.name}
              aria={`Tag ${tag.name}`}
              icon={
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
              }
              on={c.tagIds.includes(tag.id)}
              onChange={(on) => set({ tagIds: toggled(c.tagIds, tag.id, on) })}
            />
          ))
        )}
      </Column>
      <Line label="Projects">
        <Seg<'all' | 'active' | 'pick'>
          label="Projects"
          value={projectMode}
          onChange={(v) => set({ projects: v === 'pick' ? picked : v })}
          options={[
            ['all', 'All'],
            ['active', 'Active & starred'],
            ['pick', 'Pick']
          ]}
        />
      </Line>
      {projectMode === 'pick' && (
        <Column label="Only these projects">
          {(data?.projects ?? []).map((p) => (
            <Chip
              key={p.id}
              label={p.name}
              aria={`Project ${p.name}`}
              icon={
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: p.color }}
                />
              }
              on={picked.includes(p.id)}
              onChange={(on) => set({ projects: toggled(picked, p.id, on) })}
            />
          ))}
        </Column>
      )}
      {c.show === 'all' && <IncludeFields display={c.display} onChange={setDisplay} />}
      {(c.groupBy === 'status' || c.groupBy === 'priority') && (
        <GroupFields display={c.display} onChange={setDisplay} idPrefix={block.id} />
      )}
      <RowPreview display={c.display} statusLine={c.statusLine} reason={c.reason} />
      <RowFields
        display={c.display}
        onChange={setDisplay}
        extra={
          <>
            <Chip
              label="Status line"
              aria="Show status line"
              on={c.statusLine}
              onChange={(statusLine) => set({ statusLine })}
            />
            <Chip
              label="Reason"
              aria="Show reason"
              on={c.reason}
              onChange={(reason) => set({ reason })}
            />
          </>
        }
      />
    </div>
  )
}

function ProjectsFields({
  block,
  update
}: {
  block: ProjectsBlock
  update: (patch: BlockPatch) => void
}): React.JSX.Element {
  const c = block.config
  const d = c.display
  const set = (config: Partial<ProjectsBlock['config']>): void => update({ config })
  const setDisplay = (display: Partial<TreeDisplay>): void => update({ config: { display } })
  return (
    <div className="space-y-4">
      <Line label="Look">
        <Seg<ProjectsLook>
          label="Look"
          value={c.look}
          onChange={(look) => set({ look })}
          options={[
            ['cards', 'Cards'],
            ['flat', 'Flat'],
            ['accordion', 'Accordion'],
            ['dense', 'Dense']
          ]}
        />
      </Line>
      <Line label="Projects">
        <Seg<'active' | 'all'>
          label="Projects"
          value={c.projects}
          onChange={(projects) => set({ projects })}
          options={[
            ['active', 'Active & starred'],
            ['all', 'All']
          ]}
        />
      </Line>
      <Line label="Inside projects" hint="How root tasks are bucketed in each project">
        <Seg<TreeGroupBy>
          label="Inside projects"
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
      <Column
        label="Only these statuses"
        hint="Pinned tasks and active sessions show regardless of status"
      >
        <StatusChips
          value={d.treeStatusFilter}
          onChange={(treeStatusFilter) => setDisplay({ treeStatusFilter })}
        />
      </Column>
      <Column label="Only these priorities" hint="None selected = every priority. Always applied">
        <PriorityChips
          value={d.treePriorityFilter}
          onChange={(treePriorityFilter) => setDisplay({ treePriorityFilter })}
        />
      </Column>
      <IncludeFields display={d} onChange={setDisplay} />
      <GroupFields display={d} onChange={setDisplay} idPrefix={block.id} />
      <RowPreview display={d} dense={c.look === 'dense'} />
      <RowFields display={d} onChange={setDisplay} />
    </div>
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
    <div className="space-y-3">
      <Line label="Style">
        <Seg<ViewsStyle>
          label="Style"
          value={block.config.style}
          onChange={(style) => update({ config: { style } })}
          options={[
            ['list', 'List'],
            ['cards', 'Cards'],
            ['chips', 'Chips']
          ]}
        />
      </Line>
      <Column label="Views" hint="None picked = every view">
        <Chip
          label="All views"
          aria="All views"
          on={picked === null}
          onChange={(on) => update({ config: { viewIds: on ? null : [] } })}
        />
        {views.map((v) => (
          <Chip
            key={v.id}
            label={v.name}
            aria={`View ${v.name}`}
            on={picked?.includes(v.id) ?? false}
            onChange={(on) => {
              const next = toggled(picked ?? [], v.id, on)
              update({ config: { viewIds: next.length > 0 ? next : null } })
            }}
          />
        ))}
      </Column>
      <Line label="Counts" hint="Each view's sidebar badge (set in Configure view)">
        <Seg<'show' | 'hide'>
          label="Counts"
          value={block.config.counts ? 'show' : 'hide'}
          onChange={(v) => update({ config: { counts: v === 'show' } })}
          options={[
            ['show', 'Show'],
            ['hide', 'Hide']
          ]}
        />
      </Line>
    </div>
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
    <Line label="Text">
      <Input
        aria-label="Heading text"
        value={block.config.text}
        onChange={(e) => update({ config: { text: e.target.value } })}
        className="h-7 w-48 text-xs"
      />
    </Line>
  )
}

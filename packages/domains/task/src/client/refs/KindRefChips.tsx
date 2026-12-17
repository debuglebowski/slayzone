import { Bot, Code2, Cpu, GitBranch, Globe, Package, Settings, type LucideIcon } from 'lucide-react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import type { ProcessInfo, ProcessStatus } from '@slayzone/processes/shared'
import { isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import {
  RefChip,
  RefDot,
  resolveIdRef,
  useRefScope,
  type RefDotTone,
  type RefRendererProps
} from '@slayzone/refs/client'
import type { ViewDef } from '@slayzone/tabs-state'
import type { Tag } from '@slayzone/tags/shared'
import type { Task, WebPanelDefinition } from '@slayzone/task-contracts'
import { usePanelConfig } from '../usePanelConfig'
import { useTRPC } from '../trpc'
import { VIEW_ICON } from '../views/viewIcons'

/**
 * The chips for what a task page and the app's chrome hold besides tasks: projects, tags,
 * views, a task's panels and processes. Each is a `RefChip` (`@slayzone/refs`); the app
 * resolves the reference to its row and hands it in.
 */

const ICON = 'size-3 shrink-0 text-muted-foreground'

function Swatch({ color }: { color: string }): React.JSX.Element {
  // A project's or tag's own color (user data, not a theme color).
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-[3px]"
      style={{ backgroundColor: color }}
    />
  )
}

function Preview({
  title,
  lines
}: {
  title: React.ReactNode
  lines: readonly (React.ReactNode | null | false | undefined)[]
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <div className="font-medium leading-snug text-foreground">{title}</div>
      {lines.filter(Boolean).map((line, i) => (
        <div key={i} className="truncate text-xs text-muted-foreground">
          {line}
        </div>
      ))}
    </div>
  )
}

export function ProjectRefChip({
  project,
  tasks,
  label
}: {
  project: Project
  /** Every hub's tasks (the hover card counts the project's open ones). */
  tasks: readonly Task[]
  label: React.ReactNode | null
}): React.JSX.Element {
  const own = tasks.filter((t) => t.project_id === project.id && !t.archived_at && !t.parent_id)
  const open = own.filter((t) => !isCompletedStatus(t.status, project.columns_config)).length
  return (
    <RefChip
      target={{ kind: 'project', ref: project.id }}
      icon={<Swatch color={project.color} />}
      label={label ?? project.name}
      hover={
        <Preview title={project.name} lines={[`Project · ${open} open of ${own.length} tasks`]} />
      }
    />
  )
}

export function TagRefChip({
  tag,
  projects,
  label
}: {
  tag: Tag
  projects: readonly Project[]
  label: React.ReactNode | null
}): React.JSX.Element {
  const project = projects.find((p) => p.id === tag.project_id)
  return (
    <RefChip
      target={{ kind: 'tag', ref: tag.id }}
      icon={<Swatch color={tag.color} />}
      label={label ?? tag.name}
      title={`Tag${project ? ` in ${project.name}` : ''} · click to filter the board`}
    />
  )
}

export function ViewRefChip({
  view,
  label
}: {
  view: Pick<ViewDef, 'id' | 'name' | 'icon'>
  label: React.ReactNode | null
}): React.JSX.Element {
  const Icon = VIEW_ICON[view.icon]
  return (
    <RefChip
      target={{ kind: 'view', ref: view.id }}
      icon={<Icon className={ICON} />}
      label={label ?? view.name}
      title={`View · ${view.name}`}
    />
  )
}

/** A task's built-in panels by the names agents and people use for them. */
const BUILTIN_PANELS: Record<string, { id: string; name: string; icon: LucideIcon }> = {
  terminal: { id: 'terminal', name: 'Agent', icon: Bot },
  agent: { id: 'terminal', name: 'Agent', icon: Bot },
  browser: { id: 'browser', name: 'Browser', icon: Globe },
  editor: { id: 'editor', name: 'Editor', icon: Code2 },
  artifacts: { id: 'artifacts', name: 'Artifacts', icon: Package },
  git: { id: 'diff', name: 'Git', icon: GitBranch },
  diff: { id: 'diff', name: 'Git', icon: GitBranch },
  settings: { id: 'settings', name: 'Settings', icon: Settings },
  processes: { id: 'processes', name: 'Processes', icon: Cpu }
}

export interface ResolvedPanel {
  /** The panel's id in a task's layout (`diff`, `web:figma`). */
  id: string
  name: string
  icon: LucideIcon
}

/**
 * The panel a `panel:` reference names: a built-in by its name (`git`, `agent`), a web
 * panel by its id (`web:figma`, or just `figma`) or its name; null: no such panel.
 */
export function resolvePanelRef(
  ref: string,
  webPanels: readonly WebPanelDefinition[]
): ResolvedPanel | null {
  const key = ref.toLowerCase()
  const builtin = BUILTIN_PANELS[key]
  if (builtin) return builtin
  const bare = key.startsWith('web:') ? key.slice(4) : key
  const web = webPanels.find(
    (p) => p.id.toLowerCase() === `web:${bare}` || p.name.toLowerCase() === bare
  )
  return web ? { id: web.id, name: web.name, icon: Globe } : null
}

/** A `panel:` reference: one of the scope task's panels (none outside a task: text). */
export function PanelRef({ target, label, fallback }: RefRendererProps): React.ReactNode {
  const { taskId } = useRefScope()
  const { config } = usePanelConfig()
  const panel = resolvePanelRef(target.ref, config.webPanels)
  if (!panel || !taskId) return fallback
  return <PanelRefChip panel={panel} taskId={taskId} label={label} />
}

export function PanelRefChip({
  panel,
  taskId,
  label
}: {
  panel: ResolvedPanel
  /** The task whose panel it is. */
  taskId: string
  label: React.ReactNode | null
}): React.JSX.Element {
  const Icon = panel.icon
  return (
    <RefChip
      target={{ kind: 'panel', ref: panel.id }}
      taskId={taskId}
      icon={<Icon className={ICON} />}
      label={label ?? panel.name}
      title={`Open the ${panel.name} panel`}
    />
  )
}

const PROCESS_TONE: Record<ProcessStatus, RefDotTone> = {
  running: 'success',
  completed: 'muted',
  stopped: 'muted',
  orphaned: 'warning',
  error: 'destructive'
}

/** A `process:` reference, among the processes the hub runs (by id or short prefix). */
export function ProcessRef({ target, label, fallback }: RefRendererProps): React.ReactNode {
  const trpc = useTRPC()
  const { data } = useQuery(trpc.processes.listAll.queryOptions(undefined, { staleTime: 5_000 }))
  const list = data ?? []
  const id = resolveIdRef(
    target.ref.toLowerCase(),
    list.map((p) => p.id)
  )
  const process = id ? list.find((p) => p.id === id) : undefined
  if (!process) return fallback
  return <ProcessRefChip process={process} label={label} />
}

export function ProcessRefChip({
  process,
  label
}: {
  process: Pick<ProcessInfo, 'id' | 'taskId' | 'label' | 'command' | 'status' | 'cwd'>
  label: React.ReactNode | null
}): React.JSX.Element {
  return (
    <RefChip
      target={{ kind: 'process', ref: process.id }}
      taskId={process.taskId ?? undefined}
      icon={<RefDot tone={PROCESS_TONE[process.status]} />}
      label={label ?? process.label}
      hover={
        <Preview
          title={process.label}
          lines={[
            <code key="c" className="font-mono">
              {process.command}
            </code>,
            `Process · ${process.status}`,
            process.cwd
          ]}
        />
      }
    />
  )
}

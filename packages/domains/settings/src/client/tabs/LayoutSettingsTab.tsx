import {
  Info,
  AlignLeft,
  AlignRight,
  PanelLeft,
  PanelRight,
  Rows3,
  Menu,
  type LucideIcon
} from 'lucide-react'
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Switch,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  cn
} from '@slayzone/ui'
import { primaryProjectsBlock, shownSpace, useTabStore } from '@slayzone/tabs-state'
import { ShownTreeSettings } from '@slayzone/sidebar/spaces'
import type { TaskHeaderPanelMode, TaskHeaderAlign, MarkReadMode } from '@slayzone/tabs-state'
import type { LayoutLeftoversPreference } from '@slayzone/task-contracts'
import { SettingsTabIntro } from './SettingsTabIntro'

const SIDEBAR_VIEWS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'projects', label: 'Projects' },
  { value: 'tree', label: 'Tree' }
]

function SettingLabel({ children, tip }: { children: React.ReactNode; tip: string }) {
  return (
    <span className="text-sm flex items-center gap-1.5">
      {children}
      <Tooltip>
        <TooltipTrigger asChild>
          <Info className="size-3 text-muted-foreground/50 hover:text-muted-foreground shrink-0 cursor-default" />
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs leading-relaxed">
          {tip}
        </TooltipContent>
      </Tooltip>
    </span>
  )
}

function Row({ label, tip, children }: { label: string; tip: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[220px_minmax(0,1fr)] items-center gap-4">
      <SettingLabel tip={tip}>{label}</SettingLabel>
      {children}
    </div>
  )
}

function ToggleRow({
  label,
  tip,
  checked,
  onChange,
  disabled
}: {
  label: string
  tip: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <Row label={label} tip={tip}>
      <Switch aria-label={label} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </Row>
  )
}

function ButtonToggle({
  value,
  onChange,
  options
}: {
  value: string
  onChange: (v: string) => void
  options: ReadonlyArray<{ value: string; label: string; icon?: LucideIcon }>
}) {
  return (
    <div className="inline-flex w-fit justify-self-start items-center rounded-md border border-input bg-input/30 p-0.5">
      {options.map((opt) => {
        const active = opt.value === value
        const Icon = opt.icon
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors',
              active
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {Icon && <Icon className="size-3.5" />}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

function SelectChoice({
  value,
  onChange,
  options,
  width = 'w-48'
}: {
  value: string
  onChange: (v: string) => void
  options: ReadonlyArray<{ value: string; label: string }>
  width?: string
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={width}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="bottom" className="max-h-none">
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function LayoutSettingsTab() {
  const sidebarView = useTabStore((s) => s.sidebarView)
  const setSidebarView = useTabStore((s) => s.setSidebarView)
  const sidebarAutoHide = useTabStore((s) => s.sidebarAutoHide)
  const setSidebarAutoHide = useTabStore((s) => s.setSidebarAutoHide)

  const taskHeaderPanelMode = useTabStore((s) => s.taskHeaderPanelMode)
  const setTaskHeaderPanelMode = useTabStore((s) => s.setTaskHeaderPanelMode)
  const taskHeaderPanelAlign = useTabStore((s) => s.taskHeaderPanelAlign)
  const setTaskHeaderPanelAlign = useTabStore((s) => s.setTaskHeaderPanelAlign)
  const taskHeaderTitleAlign = useTabStore((s) => s.taskHeaderTitleAlign)
  const setTaskHeaderTitleAlign = useTabStore((s) => s.setTaskHeaderTitleAlign)
  const layoutSwitchLeftovers = useTabStore((s) => s.layoutSwitchLeftovers)
  const setLayoutSwitchLeftovers = useTabStore((s) => s.setLayoutSwitchLeftovers)
  const markReadMode = useTabStore((s) => s.markReadMode)
  const setMarkReadMode = useTabStore((s) => s.setMarkReadMode)
  const taskHeaderShowPrChip = useTabStore((s) => s.taskHeaderShowPrChip)
  const setTaskHeaderShowPrChip = useTabStore((s) => s.setTaskHeaderShowPrChip)

  // The tree's settings are the shown space's Projects block's (none: no tree settings).
  const activeSpace = useTabStore(shownSpace)
  const projectsBlock = primaryProjectsBlock(activeSpace)

  // Tree settings: the shown space's Projects block (Settings › Spaces has every block's).
  const isTree = sidebarView === 'tree' && projectsBlock !== null

  return (
    <>
      <SettingsTabIntro
        title="Layout"
        description="Pick the sidebar view and tune how it lists projects and tasks."
      />

      {/* Sidebar */}
      <Card>
        <CardHeader>
          <CardTitle>Sidebar</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Row label="View" tip="Choose between the Projects rail or the Tree task list">
            <SelectChoice value={sidebarView} onChange={setSidebarView} options={SIDEBAR_VIEWS} />
          </Row>
          <ToggleRow
            label="Auto-hide"
            tip="Collapse the sidebar to a hover-revealed floating panel"
            checked={sidebarAutoHide}
            onChange={setSidebarAutoHide}
          />
        </CardContent>
      </Card>

      {/* Task header */}
      <Card>
        <CardHeader>
          <CardTitle>Task header</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Row label="Panel toggle mode" tip="Tabs row or a compact icon menu">
            <ButtonToggle
              value={taskHeaderPanelMode}
              onChange={(v) => setTaskHeaderPanelMode(v as TaskHeaderPanelMode)}
              options={[
                { value: 'tabs', label: 'Tabs', icon: Rows3 },
                { value: 'menu', label: 'Menu', icon: Menu }
              ]}
            />
          </Row>
          <Row label="Panel toggle alignment" tip="Where the panel toggle sits in the header">
            <ButtonToggle
              value={taskHeaderPanelAlign}
              onChange={(v) => setTaskHeaderPanelAlign(v as TaskHeaderAlign)}
              options={[
                { value: 'left', label: 'Left', icon: PanelLeft },
                { value: 'right', label: 'Right', icon: PanelRight }
              ]}
            />
          </Row>
          <Row label="Title alignment" tip="Where the task title sits in the header">
            <ButtonToggle
              value={taskHeaderTitleAlign}
              onChange={(v) => setTaskHeaderTitleAlign(v as TaskHeaderAlign)}
              options={[
                { value: 'left', label: 'Left', icon: AlignLeft },
                { value: 'right', label: 'Right', icon: AlignRight }
              ]}
            />
          </Row>
          <Row
            label="Switching layout"
            tip="Panels with live state (sessions, pages, open files) the new layout has no place for"
          >
            <SelectChoice
              value={layoutSwitchLeftovers}
              onChange={(v) => setLayoutSwitchLeftovers(v as LayoutLeftoversPreference)}
              options={[
                { value: 'ask', label: 'Ask each time' },
                { value: 'tabs', label: 'Keep as tabs' },
                { value: 'close', label: 'Close them' }
              ]}
            />
          </Row>
          <Row
            label="Mark tasks read"
            tip="Clear a task's unread mark with the header's Mark read button, or as soon as you open it"
          >
            <SelectChoice
              value={markReadMode}
              onChange={(v) => setMarkReadMode(v as MarkReadMode)}
              options={[
                { value: 'manual', label: 'Mark read button' },
                { value: 'auto', label: 'Automatically on open' }
              ]}
            />
          </Row>
          <ToggleRow
            label="Show pull request chip in task header"
            tip="The task's PR (state, review, checks) beside its title; a click shows or hides its Pull request panel"
            checked={taskHeaderShowPrChip}
            onChange={setTaskHeaderShowPrChip}
          />
        </CardContent>
      </Card>

      {/* Tree view: the shown space's Projects block */}
      {isTree && (
        <>
          <p className="text-sm text-muted-foreground" data-testid="layout-tree-space-note">
            The project tree of the “{activeSpace.name}” space. Settings › Spaces sets up every
            space and block.
          </p>
          <Card>
            <CardHeader>
              <CardTitle>Project tree</CardTitle>
            </CardHeader>
            <CardContent className="[--settings-px:1.5rem]">
              <ShownTreeSettings />
            </CardContent>
          </Card>
        </>
      )}
    </>
  )
}

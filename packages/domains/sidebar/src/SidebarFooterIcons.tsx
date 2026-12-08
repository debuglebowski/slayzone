import { Settings, Keyboard, Megaphone, Trophy, BarChart3, Zap } from 'lucide-react'
import { TerminalStatusPopover } from '@slayzone/terminal'
import {
  IconButton,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  cn,
  useShortcutDisplay
} from '@slayzone/ui'
import { toggleSuperSlay, useSuperSlayButton } from '@slayzone/task/client'
import { useDialogStore } from '@slayzone/dialogs'
import type { ReactNode } from 'react'
import type { Task } from '@slayzone/task-contracts'
import type { OnboardingChecklistState, SidebarFooterSlot } from './types'
import { GettingStartedPopover } from './GettingStartedPopover'

interface SidebarFooterIconsProps {
  layout: 'vertical' | 'horizontal'
  tasks: Task[]
  onTaskClick?: (taskId: string) => void
  onSettings: () => void
  onUsageAnalytics: () => void
  onLeaderboard: () => void
  /** Null: no Getting Started entry (a host without onboarding, the web shell). */
  onboardingChecklist: OnboardingChecklistState | null
  /** Convex backend configured — gates the leaderboard + feedback entry points. */
  convexConfigured?: boolean
  /** App-supplied feedback entry (rendered when convex is configured). */
  feedbackSlot?: ReactNode
  /** App-supplied "Shared" toolbar entry (T-100), given the toolbar's layout. */
  sharedSlot?: SidebarFooterSlot
  trailing?: React.ReactNode
  actions?: React.ReactNode
}

export function SidebarFooterIcons({
  layout,
  tasks,
  onTaskClick,
  onSettings,
  onUsageAnalytics,
  onLeaderboard,
  onboardingChecklist,
  convexConfigured = false,
  feedbackSlot = null,
  sharedSlot,
  trailing,
  actions
}: SidebarFooterIconsProps) {
  const tooltipSide: 'top' | 'right' = layout === 'horizontal' ? 'top' : 'right'

  const containerClass = cn(
    layout === 'vertical'
      ? 'flex flex-col items-center gap-2'
      : 'grid [grid-template-columns:repeat(auto-fill,2.5rem)] gap-1 py-1 px-2 justify-start'
  )

  return (
    <div className={containerClass}>
      {actions}
      <TerminalStatusPopover tasks={tasks} onTaskClick={onTaskClick} side={tooltipSide} />
      {sharedSlot?.({ layout, tooltipSide })}
      <SuperSlayButton layout={layout} tooltipSide={tooltipSide} />

      {onboardingChecklist && (
        <GettingStartedPopover
          layout={layout}
          tooltipSide={tooltipSide}
          onboardingChecklist={onboardingChecklist}
        />
      )}
      {convexConfigured && (
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton
              aria-label="Leaderboard"
              variant="ghost"
              size="icon-lg"
              onClick={onLeaderboard}
              className="rounded-lg text-muted-foreground"
            >
              <Trophy className="size-5" />
            </IconButton>
          </TooltipTrigger>
          <TooltipContent side={tooltipSide}>Leaderboard</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            aria-label="Usage Analytics"
            variant="ghost"
            size="icon-lg"
            onClick={onUsageAnalytics}
            className="rounded-lg text-muted-foreground"
          >
            <BarChart3 className="size-5" />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide}>Usage Analytics</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            aria-label="What's New"
            variant="ghost"
            size="icon-lg"
            onClick={() => useDialogStore.getState().openChangelog()}
            className="rounded-lg text-muted-foreground"
          >
            <Megaphone className="size-5" />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide}>What's New</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            aria-label="Keyboard Shortcuts"
            variant="ghost"
            size="icon-lg"
            onClick={() => useDialogStore.getState().openShortcuts()}
            className="rounded-lg text-muted-foreground"
          >
            <Keyboard className="size-5" />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide}>Keyboard Shortcuts</TooltipContent>
      </Tooltip>
      {convexConfigured && feedbackSlot}
      {trailing}
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            aria-label="Settings"
            variant="ghost"
            size="icon-lg"
            onClick={onSettings}
            className="rounded-lg text-muted-foreground"
          >
            <Settings className="size-5" />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide}>Settings</TooltipContent>
      </Tooltip>
    </div>
  )
}

/** ⚡ SuperSlay, with the count of tasks it would take you through; none where no shell hosts it. */
function SuperSlayButton({
  layout,
  tooltipSide
}: {
  layout: 'vertical' | 'horizontal'
  tooltipSide: 'top' | 'right'
}): React.JSX.Element | null {
  const { available, count, open } = useSuperSlayButton(true)
  const shortcut = useShortcutDisplay('superslay')
  if (!available) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="SuperSlay"
          aria-pressed={open}
          onClick={toggleSuperSlay}
          data-testid="footer-superslay"
          className={cn(
            'relative inline-flex items-center justify-center rounded-lg transition-colors',
            layout === 'horizontal' ? 'size-10' : 'h-11 w-11',
            'text-muted-foreground hover:bg-accent hover:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-foreground'
          )}
        >
          <Zap className="size-5" />
          {count > 0 && (
            <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
              {count}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>
        SuperSlay{shortcut ? ` (${shortcut})` : ''}
      </TooltipContent>
    </Tooltip>
  )
}

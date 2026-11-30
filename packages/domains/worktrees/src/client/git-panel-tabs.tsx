import { AlertTriangle, ListChecks } from 'lucide-react'
import {
  cn,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useShortcutDisplay
} from '@slayzone/ui'
import { GIT_TAB_LABELS, type Task, type GitTabId } from '@slayzone/task-contracts'

export function GitPanelTabBar({
  tabOrder,
  activeTab,
  isTabVisible,
  setActiveTab,
  task,
  taskPrNumber
}: {
  tabOrder: GitTabId[]
  activeTab: GitTabId
  isTabVisible: (id: GitTabId) => boolean
  setActiveTab: (tab: GitTabId) => void
  task?: Task | null
  taskPrNumber?: string | null
}) {
  const gitGeneralShortcut = useShortcutDisplay('panel-git')
  const gitDiffShortcut = useShortcutDisplay('panel-git-diff')

  return (
    <>
      {tabOrder.map((tabId) => {
        if (!isTabVisible(tabId)) return null
        switch (tabId) {
          case 'general':
            return (
              <TabButton
                key="general"
                active={activeTab === 'general'}
                onClick={() => setActiveTab('general')}
                shortcut={gitGeneralShortcut}
              >
                General
              </TabButton>
            )
          case 'changes':
            return (
              <TabButton
                key="changes"
                active={activeTab === 'changes'}
                onClick={() => setActiveTab('changes')}
                shortcut={gitDiffShortcut}
              >
                Diff
              </TabButton>
            )
          case 'stash':
            return (
              <TabButton
                key="stash"
                active={activeTab === 'stash'}
                onClick={() => setActiveTab('stash')}
              >
                Stash
              </TabButton>
            )
          case 'worktrees':
            return (
              <TabButton
                key="worktrees"
                active={activeTab === 'worktrees'}
                onClick={() => setActiveTab('worktrees')}
              >
                Worktrees
              </TabButton>
            )
          case 'conflicts':
            return (
              <TabButton
                key="conflicts"
                active={activeTab === 'conflicts'}
                onClick={() => setActiveTab('conflicts')}
                badge
              >
                Conflicts
              </TabButton>
            )
          case 'pr':
            return (
              <TabButton key="pr" active={activeTab === 'pr'} onClick={() => setActiveTab('pr')}>
                {task ? (
                  <>
                    Pull request
                    {taskPrNumber && (
                      <span className="text-muted-foreground ml-1">#{taskPrNumber}</span>
                    )}
                  </>
                ) : (
                  'Pull requests'
                )}
              </TabButton>
            )
          default:
            return null
        }
      })}
    </>
  )
}

// --- Tab button ---

function TabButton({
  active,
  onClick,
  children,
  shortcut,
  badge
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  shortcut?: string | null
  badge?: boolean
}) {
  return (
    <button
      className={cn(
        'flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors',
        active
          ? 'bg-muted text-foreground border-border shadow-sm'
          : 'bg-muted/40 text-muted-foreground border-transparent hover:bg-muted/70 hover:text-foreground'
      )}
      onClick={onClick}
    >
      {children}
      {shortcut && (
        <span
          className={cn(
            'text-[10px] leading-none',
            active ? 'text-foreground/70' : 'text-muted-foreground'
          )}
        >
          {shortcut}
        </span>
      )}
      {badge && <AlertTriangle className="h-3 w-3 text-yellow-500" />}
    </button>
  )
}

// --- One tab: a title instead of the tab bar ---

/** A panel showing one tab names it in its header (no tab bar of one). */
export function GitPanelTitle({
  tab,
  task,
  taskPrNumber
}: {
  tab: GitTabId
  task?: Task | null
  taskPrNumber?: string | null
}) {
  const label = tab === 'pr' && !task ? 'Pull requests' : GIT_TAB_LABELS[tab]
  return (
    <span data-testid="git-panel-title" className="px-1 text-xs font-medium text-foreground">
      {label}
      {tab === 'pr' && taskPrNumber && (
        <span className="ml-1 text-muted-foreground">#{taskPrNumber}</span>
      )}
    </span>
  )
}

// --- The panel's own tabs ---

/**
 * Which tabs this panel shows (each git panel its own pick: e.g. one the diff, another
 * the pull request). "All tabs" follows the Git settings. Conflicts is not offered:
 * it joins the panel that shows the diff while conflicts last.
 */
export function GitPanelTabsMenu({
  tabOrder,
  tabs,
  canShow,
  onTabsChange
}: {
  tabOrder: GitTabId[]
  /** The panel's own pick, or null: every tab the Git settings show. */
  tabs: readonly GitTabId[] | null
  /** Whether this panel can show the tab at all (Worktrees: only without a task). */
  canShow: (id: GitTabId) => boolean
  onTabsChange: (tabs: GitTabId[] | null) => void
}) {
  const choices = tabOrder.filter((id) => id !== 'conflicts' && canShow(id))
  const picked = tabs ?? choices
  const toggle = (id: GitTabId, on: boolean): void => {
    const next = choices.filter((c) => (c === id ? on : picked.includes(c)))
    if (next.length === 0) return
    onTabsChange(next.length === choices.length ? null : next)
  }
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Panel tabs"
              data-testid="git-panel-tabs-menu"
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
            >
              <ListChecks className="size-4" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Tabs in this panel</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/60">
          Tabs in this panel
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={tabs === null}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(on) => on && onTabsChange(null)}
        >
          All tabs
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {choices.map((id) => {
          const on = tabs !== null && picked.includes(id)
          return (
            <DropdownMenuCheckboxItem
              key={id}
              checked={on}
              // The last picked tab stays: a panel shows at least one.
              disabled={on && picked.length === 1}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(next) =>
                tabs === null ? onTabsChange([id]) : toggle(id, next === true)
              }
            >
              {id === 'pr' ? 'Pull request' : GIT_TAB_LABELS[id]}
            </DropdownMenuCheckboxItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

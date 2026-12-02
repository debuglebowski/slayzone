import { AlertTriangle } from 'lucide-react'
import { cn, useShortcutDisplay } from '@slayzone/ui'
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
      aria-pressed={active}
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

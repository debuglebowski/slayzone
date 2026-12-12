import { Grid2x2Plus } from 'lucide-react'
import { TerminalSessionMenu } from '@slayzone/task-terminals'
import { PanelMenuButton, useShortcutDisplay } from '@slayzone/ui'
import { TabStrip } from '../layout/TabStrip'
import { useGroupHeaderSlotRef } from '../layout/GroupHeaderSlots'
import { useLayoutHost, type LayoutGroupHeaderProps } from '../layout/LayoutHostContext'
import { PanelMenuProvider } from './PanelMenuProvider'
import { useTaskPageContext } from './TaskPageContext'

export function SessionGroupHeader({
  group,
  controlsId
}: LayoutGroupHeaderProps): React.JSX.Element {
  const { task, canEdit, panels, mainAgentCwd } = useTaskPageContext()
  const {
    panels: { ownership }
  } = useLayoutHost()
  const ref = useGroupHeaderSlotRef(controlsId)
  const splitShortcut = useShortcutDisplay('terminal-split')
  const tabShortcut = useShortcutDisplay('terminal-new-group')
  return (
    <div
      data-panel-header
      data-testid="terminal-tabbar"
      className="flex items-center gap-1 h-10 shrink-0 px-2 bg-surface-1 border-b border-border"
    >
      <TabStrip group={group} variant="inline" />
      {canEdit && panels.canAddPanels && (
        <TerminalSessionMenu
          agentMode={task.agent_id === 'terminal' ? null : task.agent_id}
          splitShortcut={splitShortcut}
          tabShortcut={tabShortcut}
          onSplit={(mode) =>
            panels.addPanel(
              mode ? 'agent' : 'terminal',
              controlsId,
              mode ? { provider: mode } : undefined,
              { split: true }
            )
          }
          onTab={(mode) =>
            panels.addPanel(
              mode ? 'agent' : 'terminal',
              controlsId,
              mode ? { provider: mode } : undefined
            )
          }
        >
          <button
            type="button"
            aria-label="New session"
            data-testid="terminal-tab-add"
            className="size-7 shrink-0 grid place-items-center rounded-md text-muted-foreground hover:bg-accent/50"
          >
            <Grid2x2Plus className="size-4" />
          </button>
        </TerminalSessionMenu>
      )}
      <div className="ml-auto flex items-center shrink-0">
        <div ref={ref} className="flex items-center" />
        {(!mainAgentCwd || ownership.hasOtherOwner(controlsId)) && (
          <PanelMenuProvider panelId={controlsId} enabled>
            <PanelMenuButton />
          </PanelMenuProvider>
        )}
      </div>
    </div>
  )
}

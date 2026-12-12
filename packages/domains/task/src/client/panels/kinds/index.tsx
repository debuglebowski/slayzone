import type { ComponentType } from 'react'
import type { PanelTabAccessoryProps } from '../../layout/LayoutHostContext'
import type { PanelKind } from '../registry'
import type { PanelKindProps } from './types'
import { mainAgentTabId, terminalTabIdOf } from '@slayzone/task-contracts'
import { useTaskPageContext } from '../TaskPageContext'
import { AgentKind } from './AgentKind'
import { AgentProviderMenu } from './AgentProviderMenu'
import { ArtifactKind } from './ArtifactKind'
import { BrowserKind } from './BrowserKind'
import { WebKind } from './WebKind'
import { EditorKind } from './EditorKind'
import { ArtifactsKind } from './ArtifactsKind'
import { GitKind } from './GitKind'
import { SettingsKind } from './SettingsKind'
import { ProcessesKind } from './ProcessesKind'
import { ActivityKind } from './ActivityKind'
import { TerminalInstanceKind } from './TerminalInstanceKind'

/** The primary agent (`terminal`) is the task's main agent pane; any other agent instance shows its own terminal groups. */
function AgentPanelKind(props: PanelKindProps): React.JSX.Element {
  const { task, compact } = useTaskPageContext()
  const tabId = terminalTabIdOf(props.instance)
  const main = tabId ? tabId === mainAgentTabId(task) : props.instance.id === 'terminal'
  return compact || main ? <AgentKind {...props} /> : <TerminalInstanceKind {...props} />
}

/** The component of each panel kind (its metadata: PANEL_KINDS in ../registry). */
export const PANEL_KIND_COMPONENTS = {
  agent: AgentPanelKind,
  terminal: TerminalInstanceKind,
  browser: BrowserKind,
  web: WebKind,
  editor: EditorKind,
  artifacts: ArtifactsKind,
  artifact: ArtifactKind,
  git: GitKind,
  settings: SettingsKind,
  processes: ProcessesKind,
  activity: ActivityKind
} satisfies Record<PanelKind, ComponentType<PanelKindProps>>

function SessionTabAccessory({ instance }: PanelTabAccessoryProps): React.JSX.Element {
  return <AgentProviderMenu instance={instance} variant="tab" />
}

/** Extra controls a kind puts on its tab in a tab strip, beside the name. */
export const PANEL_TAB_ACCESSORIES: Partial<
  Record<PanelKind, ComponentType<PanelTabAccessoryProps>>
> = {
  agent: SessionTabAccessory,
  terminal: SessionTabAccessory
}

export type { PanelKindProps } from './types'

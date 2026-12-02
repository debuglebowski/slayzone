import { PanelMenuProvider } from './PanelMenuProvider'
import { newPanelChoiceLike } from '../layout/header/NewPanelMenu'
import type { LayoutPanelRegistry, LayoutPanelScopeProps } from '../layout/LayoutHostContext'
import { panelTabMeta } from '../layout/panelTabMeta'
import { PANEL_KIND_COMPONENTS, PANEL_TAB_ACCESSORIES } from './kinds'
import { PANEL_KINDS, type PanelKind } from './registry'
import { TaskPageProvider, useTaskPageContext } from './TaskPageContext'

/**
 * Each placed panel's task page. An inactive tab sees it as inactive — the
 * keep-alive a task tab in the background gets (PANEL_KINDS[kind].keepAlive):
 * browser, web and the agent stay mounted and park themselves; every other kind
 * goes into <Activity hidden> in its PanelFrame.
 */
function TaskPanelScope({ active, children }: LayoutPanelScopeProps): React.JSX.Element {
  const page = useTaskPageContext()
  const value = active ? page : { ...page, isActive: false, shortcutActive: false }
  return <TaskPageProvider value={value}>{children}</TaskPageProvider>
}

/** The task page's panel kinds, as the layout engine reads them (its layout host's registry). */
export const TASK_PANEL_REGISTRY: LayoutPanelRegistry<PanelKind> = {
  defs: PANEL_KINDS,
  components: PANEL_KIND_COMPONENTS,
  tabAccessories: PANEL_TAB_ACCESSORIES,
  tabMeta: (instance, names) => panelTabMeta(instance, names.webPanels, names.artifacts),
  newPanelLike: (instance, names) => newPanelChoiceLike(instance, names.webPanels),
  PanelScope: TaskPanelScope,
  PanelBody: PanelMenuProvider
}

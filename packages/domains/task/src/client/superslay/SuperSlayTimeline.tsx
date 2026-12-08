import type { PanelInstance, ViewPanelKind } from '@slayzone/task-contracts'
import { LayoutHostProvider, type LayoutHost } from '../layout/LayoutHostContext'
import { PanelCellContext } from '../layout/PanelFrame'
import { TimelinePanel } from '../views/TimelinePanel'
import { ViewContext } from '../views/ViewContext'
import { VIEW_PANEL_REGISTRY } from '../views/viewPanels'

/** The Timeline beside SuperSlay's task: its one panel, sized by its container. */
const PANEL_ID = 'superslay:timeline'

const NO_OWNERSHIP = {
  hasOtherOwner: () => false,
  claim: () => undefined,
  claimAndCloseOther: () => undefined
}

/**
 * A view's Timeline panel, hosted by SuperSlay: the same panel, its range and grouping
 * kept in SuperSlay's settings. Its lanes are SuperSlay's projects'; its Answer shows the
 * asking task in SuperSlay.
 */
export function SuperSlayTimeline({
  settings,
  onSettings,
  projectIds,
  isActive,
  onAnswer
}: {
  settings: Record<string, unknown>
  onSettings: (patch: Record<string, unknown>) => void
  /** Empty: every project. */
  projectIds: string[]
  isActive: boolean
  onAnswer: (askId: string) => void
}): React.JSX.Element {
  const instance: PanelInstance = { id: PANEL_ID, kind: 'timeline', settings }
  const host: LayoutHost<ViewPanelKind> = {
    isActive,
    shortcutActive: false,
    canEdit: true,
    panels: {
      ownership: NO_OWNERSHIP,
      focusedPanel: null,
      multipleVisiblePanels: false,
      resolvedWidths: {},
      panelOrderIdx: {},
      canAddPanels: false,
      addPanel: () => undefined,
      updateInstanceSettings: (_id, patch) => onSettings(patch)
    },
    tabNames: { webPanels: [] },
    registry: VIEW_PANEL_REGISTRY
  }
  return (
    <ViewContext
      value={{
        viewId: 'superslay',
        projectIds,
        taskFilters: [],
        isResizing: false,
        showInbox: onAnswer,
        toolbarSlot: null
      }}
    >
      <LayoutHostProvider value={host}>
        <PanelCellContext value>
          <TimelinePanel panelId={PANEL_ID} instance={instance} />
        </PanelCellContext>
      </LayoutHostProvider>
    </ViewContext>
  )
}

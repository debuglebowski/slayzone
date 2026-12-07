import { artifactIdOf } from '@slayzone/task-contracts'
import { getTaskPanels } from '../registry'
import { PanelFrame } from '../PanelFrame'
import { hidesNativeViews, useTaskPageContext } from '../TaskPageContext'
import type { PanelKindProps } from './types'

/**
 * One task artifact on its own (`artifact:*`, docs/plans/panel-model.md step 12):
 * the artifacts panel's viewer pinned to `settings.artifactId` — no tree, the
 * file's own toolbar. Opened from ⋮ → Add panel → Artifact, or a file's "Open in its own panel".
 */
export function ArtifactKind({ panelId, instance }: PanelKindProps): React.JSX.Element {
  const page = useTaskPageContext()
  const { task, canEdit, openDevServerInBrowser, panels } = page
  const { ArtifactsPanel } = getTaskPanels()
  const artifactId = artifactIdOf(instance)
  return (
    <PanelFrame
      kind="artifact"
      panelId={panelId}
      testId="artifact-panel"
      className="overflow-hidden flex flex-col"
    >
      {artifactId ? (
        <ArtifactsPanel
          // Another file is another panel's worth of state.
          key={artifactId}
          taskId={task.id}
          isResizing={hidesNativeViews(page)}
          pinnedArtifactId={artifactId}
          // Fill is this panel's own (saved with its state); a View member's stays local.
          fill={panels.instanceState.get(panelId).fill === true}
          onFillChange={
            canEdit
              ? (fill) => panels.instanceState.patch(panelId, { fill: fill || undefined })
              : undefined
          }
          onOpenUrl={openDevServerInBrowser}
          onOpenTask={page.settings.onNavigateToTask}
          readOnly={!canEdit}
        />
      ) : (
        <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
          No artifact chosen for this panel
        </div>
      )}
    </PanelFrame>
  )
}

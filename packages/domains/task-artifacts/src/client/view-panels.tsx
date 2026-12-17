import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import {
  PanelFrame,
  registerViewPanelHandle,
  useLayoutHost,
  useViewContext,
  type InjectedViewPanels,
  type LayoutPanelProps,
  type ViewArtifactFile
} from '@slayzone/task/client'
import { artifactIdOf, type ArtifactsSidebarState } from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { useTRPC, useTRPCClient } from './trpc'
import { ArtifactsPanel } from './task-panels'
import type { ArtifactsPanelHandle } from './ArtifactsPanel.types'

/**
 * A view's own artifacts (docs/plans/spaces-and-views.md, phase 2: views own artifacts
 * like tasks do): the task's Artifacts and Artifact panels, unchanged, on the view's
 * OWNER ID — the id the hub gives the user's view (`artifacts.viewOwner`), which every
 * artifact procedure takes where it takes a task id. So the tree, the editor, versions,
 * uploads, copy and paste, downloads and exports are the task's, and an agent's write
 * (`slay views artifacts …`) refreshes them like a task's.
 *
 * A view's panel keeps its own state in its instance settings (the view's layout, in
 * the user's `viewState`): the open file, the sidebar and Fill.
 */

const FEATURE = 'view-artifacts'
type Client = Parameters<typeof hubFeatureOrThrow>[0]

/** Whether this hub keeps artifacts in views (an older hub has no `artifacts.viewOwner`). */
function useHubHasViewArtifacts(): boolean | undefined {
  const client = useTRPCClient()
  return useQuery({
    queryKey: ['hub-feature', FEATURE],
    // Rejects while the hub cannot be asked (retried), never a lasting "too old".
    queryFn: () => hubFeatureOrThrow(client as unknown as Client, FEATURE),
    staleTime: Infinity
  }).data
}

const ownerKey = (viewId: string) => ['view-artifact-owner', viewId] as const

/**
 * The view's owner id (made on the hub on first use: get-or-create, idempotent).
 * `unsupported`: the hub is older than view artifacts.
 */
function useViewArtifactOwner(viewId: string): {
  ownerId: string | null
  unsupported: boolean
  error: string | null
} {
  const client = useTRPCClient()
  const supported = useHubHasViewArtifacts()
  const owner = useQuery({
    queryKey: ownerKey(viewId),
    queryFn: () => client.artifacts.viewOwner.mutate({ viewId }).then((r) => r.ownerId),
    enabled: supported === true,
    staleTime: Infinity,
    retry: 1
  })
  return {
    ownerId: owner.data ?? null,
    unsupported: supported === false,
    error: owner.error ? owner.error.message : null
  }
}

const NO_FILES: readonly ViewArtifactFile[] = []

/** The view's artifacts, id and title (the same query the Artifacts panel lists). */
export function useViewArtifactFiles(viewId: string): readonly ViewArtifactFile[] {
  const trpc = useTRPC()
  const { ownerId } = useViewArtifactOwner(viewId)
  const { data } = useQuery(
    trpc.artifacts.getByTask.queryOptions({ taskId: ownerId ?? '' }, { enabled: !!ownerId })
  )
  return data ?? NO_FILES
}

/**
 * What deletes a view's artifacts for good before the view goes (`artifacts.deleteView`,
 * on the hub its views live on). Nothing to do on a hub without view artifacts.
 */
export function useEraseViewArtifacts(): (viewId: string) => Promise<void> {
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  return useStableCallback(async (viewId: string) => {
    // A hub that cannot be asked fails the delete (the view stays): never skip the erase.
    if (!(await hubFeatureOrThrow(client as unknown as Client, FEATURE))) return
    await client.artifacts.deleteView.mutate({ viewId })
    // A new view of the same id gets a new owner.
    queryClient.removeQueries({ queryKey: ownerKey(viewId) })
  })
}

/** Why a view shows no artifacts, in the panel's middle; null when it can. */
function OwnerState({
  unsupported,
  error
}: {
  unsupported: boolean
  error: string | null
}): React.JSX.Element | null {
  const text = unsupported
    ? 'Update the hub to keep artifacts in views.'
    : error
      ? `Couldn't open this view's artifacts: ${error}`
      : null
  if (!text) return null
  return (
    <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
      {text}
    </div>
  )
}

const stringOr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const sidebarOf = (v: unknown): ArtifactsSidebarState | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as ArtifactsSidebarState) : null

/** All of the view's artifacts: the task's Artifacts panel, on the view's owner id. */
export function ViewArtifactsPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const { canEdit, panels } = useLayoutHost()
  const { viewId, isResizing } = useViewContext()
  const { ownerId, unsupported, error } = useViewArtifactOwner(viewId)
  const settings = instance.settings
  const patch = (p: Record<string, unknown>): void => panels.updateInstanceSettings(panelId, p)
  // The view routes ⇧⌘X to one panel (ViewPage): this one, when it is the target.
  const handleRef = (handle: ArtifactsPanelHandle | null): (() => void) | undefined =>
    handle
      ? registerViewPanelHandle(panelId, {
          run: (command) => {
            if (command.type === 'toggle-sidebar') handle.toggleSidebar()
            else if (command.type === 'set-sidebar') handle.setSidebarVisible(command.visible)
          }
        })
      : undefined
  return (
    <PanelFrame
      kind="artifacts"
      panelId={panelId}
      testId="view-artifacts-panel"
      className="flex flex-col overflow-hidden"
    >
      {ownerId ? (
        <ArtifactsPanel
          ref={handleRef}
          taskId={ownerId}
          ownerKind="view"
          isResizing={isResizing}
          initialActiveArtifactId={stringOr(settings.activeArtifactId)}
          onActiveArtifactIdChange={
            canEdit ? (id) => patch({ activeArtifactId: id ?? undefined }) : undefined
          }
          initialSidebarState={sidebarOf(settings.artifactsSidebar)}
          onSidebarStateChange={canEdit ? (state) => patch({ artifactsSidebar: state }) : undefined}
          fill={settings.fill === true}
          onFillChange={canEdit ? (fill) => patch({ fill: fill || undefined }) : undefined}
          onOpenInOwnPanel={
            panels.canAddPanels
              ? (artifact) => panels.addPanel('artifact', panelId, { artifactId: artifact.id })
              : undefined
          }
          readOnly={!canEdit}
        />
      ) : (
        <OwnerState unsupported={unsupported} error={error} />
      )}
    </PanelFrame>
  )
}

/** One of the view's artifacts (`settings.artifactId`); a pick of them while none is chosen. */
export function ViewArtifactPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const { canEdit, panels } = useLayoutHost()
  const { viewId, isResizing } = useViewContext()
  const { ownerId, unsupported, error } = useViewArtifactOwner(viewId)
  const files = useViewArtifactFiles(viewId)
  const wanted = artifactIdOf(instance)
  // A file of this view only (a duplicated view's panel may name another view's).
  const artifactId = wanted && files.some((f) => f.id === wanted) ? wanted : null
  return (
    <PanelFrame
      kind="artifact"
      panelId={panelId}
      testId="view-artifact-panel"
      className="flex flex-col overflow-hidden"
    >
      {!ownerId ? (
        <OwnerState unsupported={unsupported} error={error} />
      ) : artifactId ? (
        <ArtifactsPanel
          // Another file is another panel's worth of state.
          key={artifactId}
          taskId={ownerId}
          ownerKind="view"
          isResizing={isResizing}
          pinnedArtifactId={artifactId}
          fill={instance.settings.fill === true}
          onFillChange={
            canEdit
              ? (fill) => panels.updateInstanceSettings(panelId, { fill: fill || undefined })
              : undefined
          }
          readOnly={!canEdit}
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
          <span className="text-xs text-muted-foreground">
            {files.length === 0 ? 'No files in this view yet' : 'Choose a file for this panel'}
          </span>
          {canEdit && files.length > 0 && (
            <div className="flex max-h-64 w-full max-w-64 flex-col overflow-y-auto">
              {files.map((file) => (
                <button
                  key={file.id}
                  type="button"
                  data-testid={`view-artifact-pick-${file.id}`}
                  onClick={() => panels.updateInstanceSettings(panelId, { artifactId: file.id })}
                  className="flex items-center gap-2 rounded px-2 py-1 text-left text-sm text-foreground hover:bg-accent"
                >
                  <FileText className="size-3.5 shrink-0 text-chart-5" />
                  <span className="truncate">{file.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </PanelFrame>
  )
}

/** This feature's half of a view's injected panels (see task's views/viewPanels.tsx). */
export const viewArtifactPanels = {
  artifacts: ViewArtifactsPanel,
  artifact: ViewArtifactPanel,
  useArtifactFiles: useViewArtifactFiles,
  useEraseView: useEraseViewArtifacts
} satisfies Omit<InjectedViewPanels, 'tasks'>

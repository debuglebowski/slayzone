import { useState, useEffect, useCallback, useMemo } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import type {
  TaskArtifact,
  RenderMode,
  CreateArtifactInput,
  UpdateArtifactInput,
  ArtifactFolder,
  UpdateArtifactFolderInput,
  TaskArtifactLinks
} from '@slayzone/task-contracts'
import type {
  ArtifactVersion,
  VersionRef,
  DiffResult,
  PruneReport,
  ArtifactTextRead
} from '@slayzone/task-artifacts/shared'
import { useTrack } from '@slayzone/telemetry/client'
import { useHubHasFeature } from '@slayzone/transport/client'
import { toast, useDepsChanged, useStableCallback } from '@slayzone/ui'
import { exportArtifactOnThisDevice, type ArtifactExportFormat } from './artifact-export'
import {
  base64ToBytes,
  downloadArtifactOnThisDevice,
  downloadFolderOnThisDevice,
  downloadTaskZipOnThisDevice,
  type DownloadOutcome,
  type ReadArtifactChunk
} from './artifact-downloads'
import { readTextWithFallback } from './read-text-fallback'

// Downloads and exports save on this device's host (desktop dialogs, browser download),
// so they can fail for reasons the user must see (no host capability, render failure,
// unwritable path).
// These mutations were previously fired bare: a rejection became an unhandled promise
// and the click looked like a no-op — which is how all 6 procedures stayed broken
// unnoticed after the slice-9 cutover. `false` still means "user cancelled".
async function runDownload(label: string, run: () => Promise<boolean>): Promise<boolean> {
  try {
    return await run()
  } catch (e) {
    toast.error(`${label} failed`, { description: e instanceof Error ? e.message : String(e) })
    return false
  }
}

/** A download that saved without some files says which — never a silent omission. */
function reportOutcome(outcome: DownloadOutcome): boolean {
  if (outcome.skipped.length > 0) {
    const n = outcome.skipped.length
    toast.warning(`${n} ${n === 1 ? 'file was' : 'files were'} not found and left out`, {
      description: outcome.skipped.join(', ')
    })
  }
  return outcome.saved
}

/** Nothing linked (also a view's panel, which has no links). */
export const NO_ARTIFACT_LINKS: TaskArtifactLinks = { links: [], artifacts: [], folders: [] }

export interface UseArtifactsReturn {
  /** This task's own artifacts. */
  artifacts: TaskArtifact[]
  folders: ArtifactFolder[]
  /** Other tasks' entries shown here (artifact links): live, still their task's. */
  linked: TaskArtifactLinks
  /** The hub has artifact links ('artifact-links'): an older hub has none, so the panel
   *  offers no linking and reads no links. */
  linksAvailable: boolean
  /** Own and linked artifacts: what the panel can show and open. */
  shownArtifacts: TaskArtifact[]
  isLoading: boolean
  selectedId: string | null
  setSelectedId: (id: string | null) => void
  /** Select `id` unless an artifact of this task's list is already selected. */
  selectIfNone: (id: string) => void
  // Artifact ops
  createArtifact: (params: {
    title: string
    folderId?: string | null
    renderMode?: RenderMode
    content?: string
    language?: string | null
  }) => Promise<TaskArtifact | null>
  updateArtifact: (data: UpdateArtifactInput) => Promise<void>
  deleteArtifact: (id: string) => Promise<void>
  renameArtifact: (id: string, newTitle: string) => Promise<void>
  moveArtifactToFolder: (artifactId: string, folderId: string | null) => Promise<void>
  readContent: (id: string) => Promise<string | null>
  /** The in-app editor's read: the text, or why it is not shown as text. Always fresh from disk. */
  readText: (id: string) => Promise<ArtifactTextRead | null>
  saveContent: (id: string, content: string) => Promise<void>
  uploadArtifact: (source: string | File, title?: string) => Promise<TaskArtifact | null>
  uploadDir: (dirPath: string, parentFolderId?: string | null) => Promise<void>
  getFilePath: (id: string) => Promise<string | null>
  downloadFile: (id: string) => Promise<boolean>
  downloadFolder: (id: string) => Promise<boolean>
  downloadAsPdf: (id: string) => Promise<boolean>
  downloadAsPng: (id: string) => Promise<boolean>
  downloadAsHtml: (id: string) => Promise<boolean>
  downloadAllAsZip: () => Promise<boolean>
  // Versions
  listVersions: (
    artifactId: string,
    opts?: { limit?: number; offset?: number }
  ) => Promise<ArtifactVersion[]>
  readVersion: (artifactId: string, versionRef: VersionRef) => Promise<string>
  createVersion: (artifactId: string, name?: string | null) => Promise<ArtifactVersion>
  renameVersion: (
    artifactId: string,
    versionRef: VersionRef,
    newName: string | null
  ) => Promise<ArtifactVersion>
  diffVersions: (artifactId: string, a: VersionRef, b?: VersionRef) => Promise<DiffResult>
  pruneVersions: (
    artifactId: string,
    opts: { keepLast?: number; keepNamed?: boolean; keepCurrent?: boolean; dryRun?: boolean }
  ) => Promise<PruneReport>
  setCurrentVersion: (artifactId: string, versionRef: VersionRef) => Promise<ArtifactVersion>
  // Folder ops
  createFolder: (params: {
    name: string
    parentId?: string | null
  }) => Promise<ArtifactFolder | null>
  updateFolder: (data: UpdateArtifactFolderInput) => Promise<void>
  deleteFolder: (id: string) => Promise<void>
  renameFolder: (id: string, newName: string) => Promise<void>
  // Links (another task's entries shown in a task)
  /** Show these entries of this task in `targetTaskId`'s artifacts. */
  linkToTask: (
    targetTaskId: string,
    entries: { artifactIds?: string[]; folderIds?: string[] }
  ) => Promise<boolean>
  /** Show another task's entries in this task's artifacts. */
  linkHere: (entries: { artifactIds?: string[]; folderIds?: string[] }) => Promise<boolean>
  /** Stop showing a linked entry here (the entry itself stays). */
  unlink: (linkId: string) => Promise<void>
  // Path helpers
  getArtifactPath: (artifact: TaskArtifact) => string
  pathToFolderId: Map<string, string>
  folderPathMap: Map<string, string>
}

/**
 * The selected artifact, reconciled with the task's saved one (`active_artifact_id`,
 * passed in as `initialSelectedId`). The panel saves each selection 500 ms after it
 * is made (usePersistenceSaves), so the saved value trails a selection made here;
 * other windows and clients of the same task save theirs to the same field.
 */
interface Selection {
  /** The task this selection is for. */
  taskId: string | null | undefined
  /** The selected artifact. */
  id: string | null
  /** The task's saved selection, as last seen. */
  saved: string | null
  /** `saved` was changed elsewhere after the last selection made here. */
  savedIsNewer: boolean
  /** Selected here and not seen saved yet, oldest first. One landing as `saved` is this
   *  panel's own save, late when another artifact was selected since. */
  unsaved: readonly (string | null)[]
}

const selectionFor = (taskId: string | null | undefined, saved: string | null): Selection => ({
  taskId,
  id: saved,
  saved,
  savedIsNewer: false,
  unsaved: []
})

/** A selection made here: newer than anything saved so far. */
const selectHere = (s: Selection, id: string | null): Selection => ({
  ...s,
  id,
  savedIsNewer: false,
  unsaved: [...s.unsaved.filter((u) => u !== id), id]
})

/** The task's saved selection changed: a save made here landing (a quick second one
 *  replaces the first, so those before it never do), or one made elsewhere. */
function savedChanged(s: Selection, saved: string | null): Selection {
  const own = s.unsaved.indexOf(saved)
  return own === -1
    ? { ...s, saved, savedIsNewer: saved !== s.id }
    : { ...s, saved, savedIsNewer: false, unsaved: s.unsaved.slice(own + 1) }
}

export function useArtifacts(
  taskId: string | null | undefined,
  initialSelectedId?: string | null,
  /** `taskId` names a task (not a view's owner id): its links are read. */
  options?: { links?: boolean }
): UseArtifactsReturn {
  const withLinks = options?.links ?? true
  const { trackTask } = useTrack()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [artifacts, setArtifacts] = useState<TaskArtifact[]>([])
  const [folders, setFolders] = useState<ArtifactFolder[]>([])

  const saved = initialSelectedId ?? null
  const [selection, setSelection] = useState<Selection>(() => selectionFor(taskId, saved))
  const selectedId = selection.id
  // A new saved value for the same task: this panel's own save landing (it matches the
  // selection), or a selection saved from another window or client. Recorded while
  // rendering; adopted by the sync below.
  if (Object.is(selection.taskId, taskId) && !Object.is(selection.saved, saved)) {
    setSelection((s) => savedChanged(s, saved))
  }
  // On mount, a task change, and every tab re-show (<Activity> re-runs this): a task
  // change selects that task's saved artifact (the stable callback reads the latest
  // `initialSelectedId`). Otherwise the saved artifact is adopted only when it was saved
  // after the last selection made here: a re-show inside the save window must not put
  // back the previous artifact (it also collapsed a multi-select).
  const syncSelection = useStableCallback(() => {
    setSelection((s) => {
      if (!Object.is(s.taskId, taskId)) return selectionFor(taskId, saved)
      return s.savedIsNewer ? { ...s, id: s.saved, savedIsNewer: false } : s
    })
  })
  useEffect(() => {
    syncSelection()
  }, [taskId, syncSelection])
  // A selection made here (a click, the search panel, the panel's imperative handle,
  // create / upload): newer than anything saved so far.
  const setSelectedId = useCallback((id: string | null) => {
    setSelection((s) => (s.id === id && !s.savedIsNewer ? s : selectHere(s, id)))
  }, [])
  // Fetch artifacts + folders. The two queries are the source of truth; local
  // state mirrors them so optimistic mutation updates stay instant and consumers
  // keep reading synchronous arrays.
  const artifactsQuery = useQuery(
    trpc.artifacts.getByTask.queryOptions({ taskId: taskId ?? '' }, { enabled: !!taskId })
  )
  const foldersQuery = useQuery(
    trpc.artifacts.foldersGetByTask.queryOptions({ taskId: taskId ?? '' }, { enabled: !!taskId })
  )

  // Mirror only when a query hands over NEW data (a fetch or refetch — including
  // the reveal refetch of a `tasks-changed` refresh deferred while the tab was
  // hidden). Adjusted while rendering, keyed on the data's identity: an effect
  // also re-ran on every tab re-show (<Activity>) and reverted the local edits
  // below to the older cached data.
  const artifactsDataChanged = useDepsChanged([artifactsQuery.data], true)
  if (artifactsDataChanged && artifactsQuery.data) setArtifacts(artifactsQuery.data)
  const foldersDataChanged = useDepsChanged([foldersQuery.data], true)
  if (foldersDataChanged && foldersQuery.data) setFolders(foldersQuery.data)

  // Linked entries: their own query, mirrored like the two above (an edit made here,
  // e.g. a view mode, shows at once).
  // Only on a hub with artifact links: an older hub has no `artifacts.linksByTask`.
  const linksAvailable = useHubHasFeature('artifact-links') === true
  const linksEnabled = !!taskId && withLinks && linksAvailable
  const linksQuery = useQuery(
    trpc.artifacts.linksByTask.queryOptions({ taskId: taskId ?? '' }, { enabled: linksEnabled })
  )
  const [linked, setLinked] = useState<TaskArtifactLinks>(NO_ARTIFACT_LINKS)
  const linksDataChanged = useDepsChanged([linksQuery.data], true)
  if (linksDataChanged && linksQuery.data) setLinked(linksQuery.data)
  const shownArtifacts = useMemo(
    () => (linked.artifacts.length > 0 ? [...artifacts, ...linked.artifacts] : artifacts),
    [artifacts, linked.artifacts]
  )
  const knownFolders = useMemo(
    () => (linked.folders.length > 0 ? [...folders, ...linked.folders] : folders),
    [folders, linked.folders]
  )
  // Applied after any queued task-change sync (updaters run in order), so it sees
  // this task's selection.
  const selectIfNone = useStableCallback((id: string) => {
    setSelection((s) => {
      if (!Object.is(s.taskId, taskId)) return s
      if (s.id !== null && shownArtifacts.some((a) => a.id === s.id)) return s
      return selectHere(s, id)
    })
  })
  /** Apply a server row to whichever list holds it (own or linked). */
  const replaceArtifact = useCallback((updated: TaskArtifact) => {
    setArtifacts((prev) =>
      prev.some((a) => a.id === updated.id)
        ? prev.map((a) => (a.id === updated.id ? updated : a))
        : prev
    )
    setLinked((prev) =>
      prev.artifacts.some((a) => a.id === updated.id)
        ? { ...prev, artifacts: prev.artifacts.map((a) => (a.id === updated.id ? updated : a)) }
        : prev
    )
  }, [])

  // Clear local state immediately when there is no task (the queries are disabled
  // and won't emit data to drive the effects above). Adjusted during render —
  // same trigger as a `[taskId]` effect, whose mount run was a content no-op
  // (both lists start empty).
  const [stateTaskId, setStateTaskId] = useState(taskId)
  if (!Object.is(stateTaskId, taskId)) {
    setStateTaskId(taskId)
    if (!taskId) {
      setArtifacts([])
      setFolders([])
      setLinked(NO_ARTIFACT_LINKS)
    }
  }

  const isLoading =
    !!taskId &&
    (artifactsQuery.isPending || foldersQuery.isPending || (linksEnabled && linksQuery.isPending))

  // External changes refetch both lists through the app's single `tasks-changed`
  // subscription (`refreshTaskScopedQueries` in @slayzone/task), which scopes it
  // to the changed tasks and defers it while this task's tab is hidden.

  // --- Mutations ---
  // mutateAsync is a stable (bound) function across renders — the callbacks below
  // depend on it rather than the per-render mutation result object.
  const { mutateAsync: createMutate } = useMutation(trpc.artifacts.create.mutationOptions())
  const { mutateAsync: updateMutate } = useMutation(trpc.artifacts.update.mutationOptions())
  const { mutateAsync: deleteMutate } = useMutation(trpc.artifacts.delete.mutationOptions())
  const { mutateAsync: uploadMutate } = useMutation(trpc.artifacts.upload.mutationOptions())
  const { mutateAsync: uploadBlobMutate } = useMutation(trpc.artifacts.uploadBlob.mutationOptions())
  const { mutateAsync: uploadDirMutate } = useMutation(trpc.artifacts.uploadDir.mutationOptions())
  const { mutateAsync: versionsCreateMutate } = useMutation(
    trpc.artifacts.versionsCreate.mutationOptions()
  )
  const { mutateAsync: versionsRenameMutate } = useMutation(
    trpc.artifacts.versionsRename.mutationOptions()
  )
  const { mutateAsync: versionsPruneMutate } = useMutation(
    trpc.artifacts.versionsPrune.mutationOptions()
  )
  const { mutateAsync: versionsSetCurrentMutate } = useMutation(
    trpc.artifacts.versionsSetCurrent.mutationOptions()
  )
  const { mutateAsync: foldersCreateMutate } = useMutation(
    trpc.artifacts.foldersCreate.mutationOptions()
  )
  const { mutateAsync: foldersUpdateMutate } = useMutation(
    trpc.artifacts.foldersUpdate.mutationOptions()
  )
  const { mutateAsync: foldersDeleteMutate } = useMutation(
    trpc.artifacts.foldersDelete.mutationOptions()
  )
  const { mutateAsync: linkMutate } = useMutation(trpc.artifacts.link.mutationOptions())
  const { mutateAsync: unlinkMutate } = useMutation(trpc.artifacts.unlink.mutationOptions())

  // Build folder path lookup: folderId -> slash-separated path
  const folderPathMap = useMemo(() => {
    const map = new Map<string, string>()
    const byId = new Map(folders.map((f) => [f.id, f]))
    function resolve(id: string): string {
      if (map.has(id)) return map.get(id)!
      const f = byId.get(id)
      if (!f) return ''
      const path = f.parent_id ? `${resolve(f.parent_id)}/${f.name}` : f.name
      map.set(id, path)
      return path
    }
    for (const f of folders) resolve(f.id)
    return map
  }, [folders])

  // Reverse lookup: path string -> folderId
  const pathToFolderId = useMemo(() => {
    const map = new Map<string, string>()
    for (const [id, path] of folderPathMap) map.set(path, id)
    return map
  }, [folderPathMap])

  const getArtifactPath = useCallback(
    (artifact: TaskArtifact): string => {
      if (!artifact.folder_id) return artifact.title
      const folderPath = folderPathMap.get(artifact.folder_id)
      return folderPath ? `${folderPath}/${artifact.title}` : artifact.title
    },
    [folderPathMap]
  )

  // --- Artifact CRUD ---

  const createArtifact = useCallback(
    async (params: {
      title: string
      folderId?: string | null
      renderMode?: RenderMode
      content?: string
      language?: string | null
    }): Promise<TaskArtifact | null> => {
      if (!taskId) return null
      const data: CreateArtifactInput = { taskId, ...params }
      const artifact = await createMutate(data)
      if (artifact) {
        setArtifacts((prev) => [...prev, artifact])
        setSelectedId(artifact.id)
        trackTask(taskId, 'asset_created')
      }
      return artifact
    },
    [taskId, createMutate, setSelectedId, trackTask]
  )

  const updateArtifact = useCallback(
    async (data: UpdateArtifactInput): Promise<void> => {
      const updated = await updateMutate(data)
      if (updated) replaceArtifact(updated)
    },
    [updateMutate, replaceArtifact]
  )

  const deleteArtifact = useCallback(
    async (id: string): Promise<void> => {
      await deleteMutate({ id })
      setArtifacts((prev) => prev.filter((a) => a.id !== id))
      setSelection((s) => (s.id === id ? selectHere(s, null) : s))
      trackTask(taskId, 'asset_deleted')
    },
    [deleteMutate, taskId, trackTask]
  )

  const renameArtifact = useCallback(
    async (id: string, newTitle: string): Promise<void> => {
      const updated = await updateMutate({ id, title: newTitle })
      if (updated) replaceArtifact(updated)
    },
    [updateMutate, replaceArtifact]
  )

  const moveArtifactToFolder = useCallback(
    async (artifactId: string, folderId: string | null): Promise<void> => {
      const updated = await updateMutate({ id: artifactId, folderId })
      if (updated) {
        setArtifacts((prev) => prev.map((a) => (a.id === artifactId ? updated : a)))
      }
    },
    [updateMutate]
  )

  const readContent = useCallback(
    async (id: string): Promise<string | null> => {
      // Disk is the source of truth for artifact content, and this is the reload
      // path (mount + external-change reload in ArtifactContentEditor.loadFromDisk).
      // `fetchQuery` would serve a STALE cached read — e.g. the initial empty ''
      // captured on mount — so a post-save reload (the fs.watch onContentChanged
      // that fires for our OWN write, after dirty was cleared) wipes the editor
      // back to the cached empty string. staleTime:0 forces a fresh disk read.
      return queryClient.fetchQuery(
        trpc.artifacts.readContent.queryOptions({ id }, { staleTime: 0, gcTime: 0 })
      )
    },
    [queryClient, trpc]
  )

  // Same fresh-from-disk reasoning as readContent: never serve a cached read.
  const readText = useCallback(
    (id: string): Promise<ArtifactTextRead | null> =>
      readTextWithFallback(
        () =>
          queryClient.fetchQuery(
            trpc.artifacts.readText.queryOptions({ id }, { staleTime: 0, gcTime: 0 })
          ),
        () => readContent(id)
      ),
    [queryClient, trpc, readContent]
  )

  const saveContent = useCallback(
    async (id: string, content: string): Promise<void> => {
      // UI saves always mutate the latest version in place. The explicit
      // "Create version" action is the only UI path that creates new versions.
      await updateMutate({ id, content, mutateVersion: true })
    },
    [updateMutate]
  )

  const uploadArtifact = useCallback(
    async (source: string | File, title?: string): Promise<TaskArtifact | null> => {
      if (!taskId) return null
      const artifact =
        typeof source === 'string'
          ? await uploadMutate({ taskId, sourcePath: source, title })
          : await uploadBlobMutate({
              taskId,
              title: title ?? source.name,
              bytes: new Uint8Array(await source.arrayBuffer())
            })
      if (!artifact) throw new Error('The hub did not return an artifact')
      setArtifacts((prev) => (prev.some((a) => a.id === artifact.id) ? prev : [...prev, artifact]))
      setSelectedId(artifact.id)
      trackTask(taskId, 'asset_created')
      return artifact
    },
    [taskId, uploadMutate, uploadBlobMutate, setSelectedId, trackTask]
  )

  const getFilePath = useCallback(
    async (id: string): Promise<string | null> => {
      return queryClient.fetchQuery(trpc.artifacts.getFilePath.queryOptions({ id }))
    },
    [queryClient, trpc]
  )

  // Downloads save on THIS device (see artifact-downloads.ts): the hub serves the
  // bytes in bounded pieces. A fresh read every time, never a cached one.
  const readChunk = useCallback<ReadArtifactChunk>(
    async (id, offset, length) => {
      const piece = await queryClient.fetchQuery(
        trpc.artifacts.readBytesChunk.queryOptions(
          { id, offset, length },
          { staleTime: 0, gcTime: 0 }
        )
      )
      return piece === null
        ? null
        : { data: base64ToBytes(piece.data), size: piece.size, version: piece.version }
    },
    [queryClient, trpc]
  )

  const downloadFile = useCallback(
    async (id: string): Promise<boolean> =>
      runDownload('Download', async () => {
        const artifact = shownArtifacts.find((a) => a.id === id)
        return artifact
          ? reportOutcome(await downloadArtifactOnThisDevice(artifact, readChunk))
          : false
      }),
    [shownArtifacts, readChunk]
  )

  const downloadFolder = useCallback(
    async (id: string): Promise<boolean> =>
      runDownload('Folder download', async () =>
        reportOutcome(await downloadFolderOnThisDevice(knownFolders, shownArtifacts, id, readChunk))
      ),
    [knownFolders, shownArtifacts, readChunk]
  )

  // PDF/PNG/HTML render on THIS device (see exportArtifactOnThisDevice): the hub
  // only serves the content.
  const exportOnThisDevice = useCallback(
    async (id: string, format: ArtifactExportFormat): Promise<boolean> => {
      const artifact = shownArtifacts.find((a) => a.id === id)
      if (!artifact) return false
      const content = await readContent(id)
      if (content === null) throw new Error('Artifact file not found')
      return exportArtifactOnThisDevice(artifact, content, format)
    },
    [shownArtifacts, readContent]
  )

  const downloadAsPdf = useCallback(
    async (id: string): Promise<boolean> =>
      runDownload('PDF export', () => exportOnThisDevice(id, 'pdf')),
    [exportOnThisDevice]
  )

  const downloadAsPng = useCallback(
    async (id: string): Promise<boolean> =>
      runDownload('PNG export', () => exportOnThisDevice(id, 'png')),
    [exportOnThisDevice]
  )

  const downloadAsHtml = useCallback(
    async (id: string): Promise<boolean> =>
      runDownload('HTML export', () => exportOnThisDevice(id, 'html')),
    [exportOnThisDevice]
  )

  const downloadAllAsZip = useCallback(async (): Promise<boolean> => {
    if (!taskId) return false
    return runDownload('ZIP export', async () =>
      reportOutcome(await downloadTaskZipOnThisDevice(folders, artifacts, readChunk))
    )
  }, [taskId, folders, artifacts, readChunk])

  const uploadDir = useCallback(
    async (dirPath: string, parentFolderId?: string | null): Promise<void> => {
      if (!taskId) return
      await uploadDirMutate({
        taskId,
        dirPath,
        parentFolderId: parentFolderId ?? null
      })
      // Reload everything after bulk operation
      const [newArtifacts, newFolders] = await Promise.all([
        queryClient.fetchQuery(trpc.artifacts.getByTask.queryOptions({ taskId })),
        queryClient.fetchQuery(trpc.artifacts.foldersGetByTask.queryOptions({ taskId }))
      ])
      setArtifacts(newArtifacts)
      setFolders(newFolders)
    },
    [taskId, queryClient, trpc, uploadDirMutate]
  )

  // --- Versions ---

  const listVersions = useCallback(
    async (
      artifactId: string,
      opts?: { limit?: number; offset?: number }
    ): Promise<ArtifactVersion[]> => {
      return queryClient.fetchQuery(
        trpc.artifacts.versionsList.queryOptions({ artifactId, ...opts })
      )
    },
    [queryClient, trpc]
  )

  const readVersion = useCallback(
    async (artifactId: string, versionRef: VersionRef): Promise<string> => {
      return queryClient.fetchQuery(
        trpc.artifacts.versionsRead.queryOptions({ artifactId, versionRef })
      )
    },
    [queryClient, trpc]
  )

  const createVersion = useCallback(
    async (artifactId: string, name?: string | null): Promise<ArtifactVersion> => {
      return versionsCreateMutate({ artifactId, name })
    },
    [versionsCreateMutate]
  )

  const renameVersion = useCallback(
    async (
      artifactId: string,
      versionRef: VersionRef,
      newName: string | null
    ): Promise<ArtifactVersion> => {
      return versionsRenameMutate({ artifactId, versionRef, newName })
    },
    [versionsRenameMutate]
  )

  const diffVersions = useCallback(
    async (artifactId: string, a: VersionRef, b?: VersionRef): Promise<DiffResult> => {
      return queryClient.fetchQuery(trpc.artifacts.versionsDiff.queryOptions({ artifactId, a, b }))
    },
    [queryClient, trpc]
  )

  const pruneVersions = useCallback(
    async (
      artifactId: string,
      opts: { keepLast?: number; keepNamed?: boolean; keepCurrent?: boolean; dryRun?: boolean }
    ): Promise<PruneReport> => {
      return versionsPruneMutate({ artifactId, ...opts })
    },
    [versionsPruneMutate]
  )

  const setCurrentVersion = useCallback(
    async (artifactId: string, versionRef: VersionRef): Promise<ArtifactVersion> => {
      const v = await versionsSetCurrentMutate({ artifactId, versionRef })
      // Refresh artifact rows so current_version_id in local state matches DB.
      if (taskId) {
        const refreshed = await queryClient.fetchQuery(
          trpc.artifacts.getByTask.queryOptions({ taskId })
        )
        setArtifacts(refreshed)
        if (linked.artifacts.some((a) => a.id === artifactId))
          setLinked(
            await queryClient.fetchQuery(trpc.artifacts.linksByTask.queryOptions({ taskId }))
          )
      }
      return v
    },
    [taskId, queryClient, trpc, versionsSetCurrentMutate, linked.artifacts]
  )

  // --- Folder CRUD ---

  const createFolder = useCallback(
    async (params: { name: string; parentId?: string | null }): Promise<ArtifactFolder | null> => {
      if (!taskId) return null
      const folder = await foldersCreateMutate({ taskId, ...params })
      if (folder) {
        setFolders((prev) => [...prev, folder])
      }
      return folder
    },
    [taskId, foldersCreateMutate]
  )

  const updateFolder = useCallback(
    async (data: UpdateArtifactFolderInput): Promise<void> => {
      const updated = await foldersUpdateMutate(data)
      if (updated) {
        setFolders((prev) => prev.map((f) => (f.id === data.id ? updated : f)))
      }
    },
    [foldersUpdateMutate]
  )

  const deleteFolder = useCallback(
    async (id: string): Promise<void> => {
      await foldersDeleteMutate({ id })
      setFolders((prev) => prev.filter((f) => f.id !== id))
      // Artifacts in deleted folder get folder_id = NULL (DB handles it), refresh local state
      setArtifacts((prev) => prev.map((a) => (a.folder_id === id ? { ...a, folder_id: null } : a)))
    },
    [foldersDeleteMutate]
  )

  // --- Links ---

  const linkToTask = useCallback(
    async (
      targetTaskId: string,
      entries: { artifactIds?: string[]; folderIds?: string[] }
    ): Promise<boolean> =>
      linksAvailable
        ? linkMutate({ taskId: targetTaskId, ...entries }).then(
            () => true,
            (e: unknown) => {
              toast.error('Could not link', {
                description: e instanceof Error ? e.message : String(e)
              })
              return false
            }
          )
        : Promise.resolve(false),
    [linksAvailable, linkMutate]
  )

  const refreshLinks = useCallback(async (): Promise<TaskArtifactLinks> => {
    if (!taskId || !linksAvailable) return NO_ARTIFACT_LINKS
    const next = await queryClient.fetchQuery(
      trpc.artifacts.linksByTask.queryOptions({ taskId }, { staleTime: 0 })
    )
    setLinked(next)
    return next
  }, [taskId, linksAvailable, queryClient, trpc])

  const linkHere = useCallback(
    async (entries: { artifactIds?: string[]; folderIds?: string[] }): Promise<boolean> => {
      if (!taskId || !(await linkToTask(taskId, entries))) return false
      await refreshLinks()
      return true
    },
    [taskId, linkToTask, refreshLinks]
  )

  const unlink = useCallback(
    async (linkId: string): Promise<void> => {
      if (!taskId || !linksAvailable) return
      const wasLinked = new Set(linked.artifacts.map((a) => a.id))
      await unlinkMutate({ taskId, linkIds: [linkId] })
      const next = await refreshLinks()
      // A linked artifact no other link still shows leaves the selection.
      const still = new Set(next.artifacts.map((a) => a.id))
      setSelection((s) =>
        s.id && wasLinked.has(s.id) && !still.has(s.id) ? selectHere(s, null) : s
      )
    },
    [taskId, linksAvailable, linked.artifacts, unlinkMutate, refreshLinks]
  )

  const renameFolder = useCallback(
    async (id: string, newName: string): Promise<void> => {
      const updated = await foldersUpdateMutate({ id, name: newName })
      if (updated) {
        setFolders((prev) => prev.map((f) => (f.id === id ? updated : f)))
      }
    },
    [foldersUpdateMutate]
  )

  return {
    artifacts,
    folders,
    linked,
    linksAvailable,
    shownArtifacts,
    linkToTask,
    linkHere,
    unlink,
    isLoading,
    selectedId,
    setSelectedId,
    selectIfNone,
    createArtifact,
    updateArtifact,
    deleteArtifact,
    renameArtifact,
    moveArtifactToFolder,
    readContent,
    readText,
    saveContent,
    uploadArtifact,
    uploadDir,
    getFilePath,
    downloadFile,
    downloadFolder,
    downloadAsPdf,
    downloadAsPng,
    downloadAsHtml,
    downloadAllAsZip,
    listVersions,
    readVersion,
    createVersion,
    renameVersion,
    diffVersions,
    pruneVersions,
    setCurrentVersion,
    createFolder,
    updateFolder,
    deleteFolder,
    renameFolder,
    getArtifactPath,
    pathToFolderId,
    folderPathMap
  }
}

import { useMemo } from 'react'
import type { TopLevelEntryRef } from '@slayzone/projects-contracts'
import { useDialogStore } from '@slayzone/dialogs'
import {
  primaryProjectsBlock,
  shownSpace,
  createFolder,
  createFolderWith,
  deleteFolder,
  moveProject,
  reorderFolder,
  reorderTopLevel,
  setFolderCollapsed,
  useTabStore,
  type ProjectFolder,
  type ProjectFolders,
  type ProjectsBlock
} from '@slayzone/tabs-state'

/** What the sidebar can do to one Projects block's folders. */
export interface FolderActions {
  /** A new, empty folder at the end of the top level. */
  createFolder: (name?: string) => void
  /** A folder from dropped projects (Discord's drag-onto gesture). */
  createFolderWith: (projectIds: string[]) => void
  deleteFolder: (folderId: string) => void
  setCollapsed: (folderId: string, collapsed: boolean) => void
  /** The full top-level list (loose projects and folders) in a new order. */
  reorderTopLevel: (refs: TopLevelEntryRef[]) => void
  /** A project into a folder at an index, or out to the top level (`folderId` null). */
  moveProject: (projectId: string, folderId: string | null, index: number) => void
  reorderFolder: (folderId: string, projectIds: string[]) => void
  /** The folder settings dialog (rename, delete). */
  openSettings: (folder: ProjectFolder) => void
}

/**
 * The folder actions of the block `blockId` in `spaceId`. `projectIds` = every project,
 * in the sidebar's order (new folders go after all of them).
 */
export function folderActions(
  spaceId: string,
  blockId: string,
  projectIds: readonly string[]
): FolderActions {
  const change = (fn: (f: ProjectFolders) => ProjectFolders): void =>
    useTabStore.getState().updateProjectFolders(spaceId, blockId, fn)
  return {
    createFolder: (name) => change((f) => createFolder(f, projectIds, { name })),
    createFolderWith: (ids) => change((f) => createFolderWith(f, projectIds, ids)),
    deleteFolder: (id) => change((f) => deleteFolder(f, id)),
    setCollapsed: (id, collapsed) => change((f) => setFolderCollapsed(f, id, collapsed)),
    reorderTopLevel: (refs) => change((f) => reorderTopLevel(f, projectIds, refs)),
    moveProject: (projectId, folderId, index) =>
      change((f) => moveProject(f, projectIds, projectId, folderId, index)),
    reorderFolder: (id, ids) => change((f) => reorderFolder(f, id, ids)),
    openSettings: (folder) =>
      useDialogStore
        .getState()
        .openGroupSettings({ spaceId, blockId, folder: { id: folder.id, name: folder.name } })
  }
}

/** Projects in the sidebar's order (by `sort_order`, which the hub order already ranks). */
export function sidebarOrder<P extends { id: string; sort_order?: number | null }>(
  projects: readonly P[]
): P[] {
  return [...projects].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
}

/**
 * The shown space's main Projects block (`shownSpace`, `primaryProjectsBlock`): where the
 * rail draws its folders and where New folder makes one. Null when the space has none.
 */
export function useShownFoldersBlock(): { spaceId: string; block: ProjectsBlock } | null {
  const space = useTabStore(shownSpace)
  const block = primaryProjectsBlock(space)
  const spaceId = space.id
  return useMemo(() => (block ? { spaceId, block } : null), [spaceId, block])
}

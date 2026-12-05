import type { Project, TopLevelEntryRef } from '@slayzone/projects-contracts'
import {
  folderMembers,
  topLevelRefs,
  type ProjectFolder,
  type ProjectFolders
} from '@slayzone/tabs-state'

/**
 * One slot in a Projects block's top level — a loose project, or a folder with its
 * (ordered) member projects. Shared by the rail view (Discord folders) and the tree
 * view (labeled sections). Folders are the block's own (`project-folders.ts`).
 */
export type TopLevelEntry =
  | { kind: 'project'; id: string; project: Project }
  | { kind: 'group'; id: string; group: ProjectFolder; projects: Project[] }

/**
 * A block's top level for `projects` (in the sidebar's order): folders and loose
 * projects in the block's order, unplaced loose projects after. A folder's members are
 * the ones in `projects`, so a filtered list leaves a folder with only its shown members.
 */
export function buildTopLevelEntries(
  projects: readonly Project[],
  folders: ProjectFolders
): TopLevelEntry[] {
  const byId = new Map(projects.map((p) => [p.id, p]))
  const ids = projects.map((p) => p.id)
  const folderById = new Map(folders.folders.map((f) => [f.id, f]))
  return topLevelRefs(folders, ids).flatMap((ref): TopLevelEntry[] => {
    if (ref.kind === 'project') {
      const project = byId.get(ref.id)
      return project ? [{ kind: 'project', id: ref.id, project }] : []
    }
    const group = folderById.get(ref.id)!
    const members = folderMembers(group, ids).map((id) => byId.get(id)!)
    return [{ kind: 'group', id: ref.id, group, projects: members }]
  })
}

/** Flatten entries into the top-level reorder payload shape. */
export function entriesToRefs(entries: TopLevelEntry[]): TopLevelEntryRef[] {
  return entries.map((e) => ({ kind: e.kind, id: e.id }))
}

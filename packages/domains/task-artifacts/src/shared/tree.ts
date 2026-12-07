import type {
  ArtifactFolder,
  ArtifactLink,
  TaskArtifact,
  TaskArtifactLinks
} from '@slayzone/task-contracts'

/** A task's artifacts as a tree: each level's folders and artifacts, keyed by parent. */
export interface ArtifactTreeGroups {
  /** Folders by `parent_id`; `null` = the top level. */
  childFolders: Map<string | null, ArtifactFolder[]>
  /** Artifacts by `folder_id`; `null` = the top level. */
  artifactsByFolder: Map<string | null, TaskArtifact[]>
}

/**
 * Groups a task's flat folder + artifact lists (`artifacts.foldersGetByTask` /
 * `artifacts.getByTask`) into its tree, every level sorted by name (folders) and title
 * (artifacts) with numeric, case-insensitive collation — the order the artifacts panel
 * shows (a level shows its folders first, then its artifacts). The stored `order` is not
 * used. DOM-free: the desktop panel (`useArtifactTree`) and the phone share it.
 */
export function groupArtifactTree(
  folders: readonly ArtifactFolder[],
  artifacts: readonly TaskArtifact[]
): ArtifactTreeGroups {
  const childFolders = new Map<string | null, ArtifactFolder[]>()
  for (const f of folders) {
    const arr = childFolders.get(f.parent_id) ?? []
    arr.push(f)
    childFolders.set(f.parent_id, arr)
  }
  const artifactsByFolder = new Map<string | null, TaskArtifact[]>()
  for (const a of artifacts) {
    const arr = artifactsByFolder.get(a.folder_id) ?? []
    arr.push(a)
    artifactsByFolder.set(a.folder_id, arr)
  }
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  for (const arr of childFolders.values()) arr.sort((a, b) => collator.compare(a.name, b.name))
  for (const arr of artifactsByFolder.values())
    arr.sort((a, b) => collator.compare(a.title, b.title))
  return { childFolders, artifactsByFolder }
}

/** The key of the linked section's top level in {@link groupLinkedArtifactTree}'s maps. */
export const LINKED_ROOT = '\u0000linked'

export interface LinkedArtifactTreeGroups extends ArtifactTreeGroups {
  /** The link that shows each top-level linked entry, by the entry's id. */
  linkOf: Map<string, ArtifactLink>
}

/**
 * Other tasks' entries a task shows (`artifacts.linksByTask`) as a tree of their own:
 * each linked artifact and folder at the top ({@link LINKED_ROOT}), a linked folder's
 * contents under it as in its task. An entry linked AND inside a linked folder shows in
 * both places. Sorted like {@link groupArtifactTree}: folders first, by name.
 */
export function groupLinkedArtifactTree(linked: TaskArtifactLinks): LinkedArtifactTreeGroups {
  const linkOf = new Map<string, ArtifactLink>()
  for (const l of linked.links) linkOf.set((l.artifact_id ?? l.folder_id)!, l)
  const shownFolders = new Set(linked.folders.map((f) => f.id))
  const childFolders = new Map<string | null, ArtifactFolder[]>()
  const artifactsByFolder = new Map<string | null, TaskArtifact[]>()
  const push = <T>(map: Map<string | null, T[]>, key: string, item: T): void => {
    const arr = map.get(key) ?? []
    arr.push(item)
    map.set(key, arr)
  }
  for (const f of linked.folders) {
    if (linkOf.has(f.id)) push(childFolders, LINKED_ROOT, f)
    if (f.parent_id && shownFolders.has(f.parent_id)) push(childFolders, f.parent_id, f)
  }
  for (const a of linked.artifacts) {
    if (linkOf.has(a.id)) push(artifactsByFolder, LINKED_ROOT, a)
    if (a.folder_id && shownFolders.has(a.folder_id)) push(artifactsByFolder, a.folder_id, a)
  }
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  for (const arr of childFolders.values()) arr.sort((a, b) => collator.compare(a.name, b.name))
  for (const arr of artifactsByFolder.values())
    arr.sort((a, b) => collator.compare(a.title, b.title))
  return { childFolders, artifactsByFolder, linkOf }
}

/**
 * Project folders of one Projects block: named, foldable groups of projects, and the
 * block's top-level order of folders and loose projects. Each block has its own, so
 * each space can group its projects its own way (a new block starts with none).
 *
 * Before folders moved here, they were hub-wide rows (`project_groups`, a project's
 * `group_id`), the same for every space and every user of a hub. `importHubGroups` turns
 * those into a block's folders once per hub (`useTabStore.importHubProjectGroups`).
 *
 * The model:
 * - `folders`: each folder's member project ids, in its order. A project is in at most
 *   one folder of a block.
 * - `order`: the top-level order — every folder id, and the loose projects placed so
 *   far. A loose project not in it (a new project, or one nobody has moved yet) comes
 *   after everything placed, in the sidebar's own project order.
 *
 * Ids of projects this window does not know (a hub not connected) stay where they are:
 * an edit keeps them in place, so they are back where they were once their hub is.
 *
 * Content erasure removes erased project ids from these arrays (`viewState` scrub), so
 * a folder can only lose members.
 *
 * Pure functions only; `projectIds` is every known project, in the sidebar's order.
 */
import type { TopLevelEntryRef } from '@slayzone/projects-contracts'

export interface ProjectFolder {
  id: string
  /** Empty = unnamed (shown as "Folder"). */
  name: string
  collapsed: boolean
  /** Member project ids, in the folder's order. */
  projectIds: string[]
}

export interface ProjectFolders {
  folders: ProjectFolder[]
  /** Top-level order: every folder id, and the loose projects placed so far. */
  order: string[]
}

export const NO_PROJECT_FOLDERS: ProjectFolders = { folders: [], order: [] }

const randomId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export const newFolderId = (): string => `folder-${randomId()}`

// ── Reading ─────────────────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Saved folders, cleaned: malformed folders dropped, a project in one folder only (the
 * first), an id once in `order`, and every folder in `order` (a missing one last).
 */
export function parseProjectFolders(rawFolders: unknown, rawOrder: unknown): ProjectFolders {
  const folders: ProjectFolder[] = []
  const folderIds = new Set<string>()
  const grouped = new Set<string>()
  for (const raw of Array.isArray(rawFolders) ? rawFolders : []) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id || folderIds.has(raw.id)) continue
    folderIds.add(raw.id)
    const projectIds: string[] = []
    for (const id of Array.isArray(raw.projectIds) ? raw.projectIds : []) {
      if (typeof id !== 'string' || grouped.has(id)) continue
      grouped.add(id)
      projectIds.push(id)
    }
    folders.push({
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name : '',
      collapsed: raw.collapsed === true,
      projectIds
    })
  }
  const order: string[] = []
  const seen = new Set<string>()
  for (const id of Array.isArray(rawOrder) ? rawOrder : []) {
    if (typeof id !== 'string' || seen.has(id) || grouped.has(id)) continue
    seen.add(id)
    order.push(id)
  }
  for (const f of folders) if (!seen.has(f.id)) order.push(f.id)
  return { folders, order }
}

/** The folder a project is in, if any. */
export function folderOfProject(f: ProjectFolders, projectId: string): ProjectFolder | null {
  return f.folders.find((x) => x.projectIds.includes(projectId)) ?? null
}

/**
 * The full top-level list: folders and loose known projects, in the block's order; loose
 * projects not placed yet after them, in `projectIds` order.
 */
export function topLevelRefs(f: ProjectFolders, projectIds: readonly string[]): TopLevelEntryRef[] {
  const known = new Set(projectIds)
  const folderIds = new Set(f.folders.map((x) => x.id))
  const grouped = new Set(f.folders.flatMap((x) => x.projectIds))
  const out: TopLevelEntryRef[] = []
  const placed = new Set<string>()
  for (const id of f.order) {
    if (placed.has(id)) continue
    if (folderIds.has(id)) out.push({ kind: 'group', id })
    else if (known.has(id) && !grouped.has(id)) out.push({ kind: 'project', id })
    else continue
    placed.add(id)
  }
  for (const x of f.folders) {
    if (!placed.has(x.id)) {
      placed.add(x.id)
      out.push({ kind: 'group', id: x.id })
    }
  }
  for (const id of projectIds) {
    if (!placed.has(id) && !grouped.has(id)) {
      placed.add(id)
      out.push({ kind: 'project', id })
    }
  }
  return out
}

/** A folder's known members, in its order. */
export function folderMembers(folder: ProjectFolder, projectIds: readonly string[]): string[] {
  const known = new Set(projectIds)
  return folder.projectIds.filter((id) => known.has(id))
}

/** `projectIds` as the block lists them: its top level, each folder's members in place. */
export function projectsInOrder(f: ProjectFolders, projectIds: readonly string[]): string[] {
  const folderById = new Map(f.folders.map((x) => [x.id, x]))
  return topLevelRefs(f, projectIds).flatMap((ref) => {
    if (ref.kind === 'project') return [ref.id]
    const folder = folderById.get(ref.id)
    return folder ? folderMembers(folder, projectIds) : []
  })
}

// ── Writing ─────────────────────────────────────────────────────────────────────

/**
 * `next` (known ids in their new order) with every id of `previous` it does not
 * mention put back after the id it followed before — so an unknown project keeps its
 * place, and a known one left out (it moved into a folder) is not re-added.
 */
function keepUnknown(
  previous: readonly string[],
  next: readonly string[],
  isKnown: (id: string) => boolean
): string[] {
  const out = [...next]
  const present = new Set(out)
  let after: string | null = null
  for (const id of previous) {
    if (present.has(id)) {
      after = id
      continue
    }
    if (isKnown(id)) continue
    const at = after === null ? 0 : out.indexOf(after) + 1
    out.splice(at, 0, id)
    present.add(id)
    after = id
  }
  return out
}

/** `order` set to `refs` (known ids), unknown projects kept in place. */
function withOrder(
  f: ProjectFolders,
  folders: ProjectFolder[],
  refs: readonly TopLevelEntryRef[],
  projectIds: readonly string[]
): ProjectFolders {
  const known = new Set([...projectIds, ...folders.map((x) => x.id)])
  const grouped = new Set(folders.flatMap((x) => x.projectIds))
  const order = keepUnknown(
    f.order,
    refs.map((r) => r.id),
    (id) => known.has(id) || grouped.has(id) || f.folders.some((x) => x.id === id)
  )
  return parseProjectFolders(folders, order)
}

/** Remove a project from every folder. */
function ungroup(folders: readonly ProjectFolder[], projectId: string): ProjectFolder[] {
  return folders.map((x) =>
    x.projectIds.includes(projectId)
      ? { ...x, projectIds: x.projectIds.filter((id) => id !== projectId) }
      : x
  )
}

/** A new, empty folder at the end of the top level (folded, like a new folder always was). */
export function createFolder(
  f: ProjectFolders,
  projectIds: readonly string[],
  init: { id?: string; name?: string } = {}
): ProjectFolders {
  const folder: ProjectFolder = {
    id: init.id ?? newFolderId(),
    name: (init.name ?? '').trim(),
    collapsed: true,
    projectIds: []
  }
  const refs = [...topLevelRefs(f, projectIds), { kind: 'group' as const, id: folder.id }]
  return withOrder(f, [...f.folders, folder], refs, projectIds)
}

/**
 * A folder made of `members` (one project dropped on another): it takes the top-level
 * place of the first member found there, else goes last. Members leave other folders.
 */
export function createFolderWith(
  f: ProjectFolders,
  projectIds: readonly string[],
  members: readonly string[],
  init: { id?: string; name?: string } = {}
): ProjectFolders {
  if (members.length === 0) return f
  const memberSet = new Set(members)
  const folder: ProjectFolder = {
    id: init.id ?? newFolderId(),
    name: (init.name ?? '').trim(),
    collapsed: true,
    projectIds: [...memberSet]
  }
  const refs: TopLevelEntryRef[] = []
  let inserted = false
  for (const r of topLevelRefs(f, projectIds)) {
    if (r.kind === 'project' && memberSet.has(r.id)) {
      if (!inserted) refs.push({ kind: 'group', id: folder.id })
      inserted = true
      continue
    }
    refs.push(r)
  }
  if (!inserted) refs.push({ kind: 'group', id: folder.id })
  let folders = f.folders
  for (const id of memberSet) folders = ungroup(folders, id)
  return withOrder(f, [...folders, folder], refs, projectIds)
}

/**
 * A folder removed; its members take its place at the top level, in its order. Needs no
 * project list: only placed ids move, and every one keeps its place.
 */
export function deleteFolder(f: ProjectFolders, folderId: string): ProjectFolders {
  const folder = f.folders.find((x) => x.id === folderId)
  if (!folder) return f
  const folders = f.folders.filter((x) => x.id !== folderId)
  // Every member, known or not, takes the folder's place.
  return parseProjectFolders(
    folders,
    f.order.flatMap((id) => (id === folderId ? folder.projectIds : [id]))
  )
}

/**
 * A project moved into a folder at `index` among its known members, or out to the top
 * level (`folderId` null) at `index` in the full top-level list.
 */
export function moveProject(
  f: ProjectFolders,
  projectIds: readonly string[],
  projectId: string,
  folderId: string | null,
  index: number
): ProjectFolders {
  if (folderId !== null && !f.folders.some((x) => x.id === folderId)) return f
  const folders = ungroup(f.folders, projectId)
  if (folderId === null) {
    const refs = topLevelRefs({ folders, order: f.order }, projectIds).filter(
      (r) => !(r.kind === 'project' && r.id === projectId)
    )
    refs.splice(Math.max(0, Math.min(index, refs.length)), 0, { kind: 'project', id: projectId })
    return withOrder(f, folders, refs, projectIds)
  }
  const target = folders.find((x) => x.id === folderId)!
  const known = folderMembers(target, projectIds)
  const before = known[Math.max(0, index)]
  const members = [...target.projectIds]
  const at = before === undefined ? members.length : members.indexOf(before)
  members.splice(at, 0, projectId)
  const next = folders.map((x) => (x.id === folderId ? { ...x, projectIds: members } : x))
  return withOrder(
    f,
    next,
    topLevelRefs({ folders: next, order: f.order }, projectIds).filter(
      (r) => !(r.kind === 'project' && r.id === projectId)
    ),
    projectIds
  )
}

/** The top level in a new order (folders and loose known projects). */
export function reorderTopLevel(
  f: ProjectFolders,
  projectIds: readonly string[],
  refs: readonly TopLevelEntryRef[]
): ProjectFolders {
  const folderIds = new Set(f.folders.map((x) => x.id))
  const grouped = new Set(f.folders.flatMap((x) => x.projectIds))
  // Only what is top level now: a stale ref can neither add a folder nor ungroup a member.
  const valid = refs.filter((r) =>
    r.kind === 'group' ? folderIds.has(r.id) : !grouped.has(r.id) && projectIds.includes(r.id)
  )
  const listed = new Set(valid.map((r) => r.id))
  const rest = topLevelRefs(f, projectIds).filter((r) => !listed.has(r.id))
  return withOrder(f, f.folders, [...valid, ...rest], projectIds)
}

/** A folder's known members in a new order; members this window does not know stay last. */
export function reorderFolder(
  f: ProjectFolders,
  folderId: string,
  ids: readonly string[]
): ProjectFolders {
  const folder = f.folders.find((x) => x.id === folderId)
  if (!folder) return f
  const current = new Set(folder.projectIds)
  const next = [...new Set(ids.filter((id) => current.has(id)))]
  const projectIds = [...next, ...folder.projectIds.filter((id) => !next.includes(id))]
  return {
    ...f,
    folders: f.folders.map((x) => (x.id === folderId ? { ...x, projectIds } : x))
  }
}

export function renameFolder(f: ProjectFolders, folderId: string, name: string): ProjectFolders {
  return {
    ...f,
    folders: f.folders.map((x) => (x.id === folderId ? { ...x, name: name.trim() } : x))
  }
}

export function setFolderCollapsed(
  f: ProjectFolders,
  folderId: string,
  collapsed: boolean
): ProjectFolders {
  return {
    ...f,
    folders: f.folders.map((x) => (x.id === folderId ? { ...x, collapsed } : x))
  }
}

// ── The hub-wide folders of older releases ──────────────────────────────────────

/** A hub's folders as an older release kept them: the group rows and its projects. */
export interface HubProjectGroups {
  groups: ReadonlyArray<{ id: string; name: string; collapsed: number | boolean }>
  /** The hub's projects in the sidebar's order (rank across both kinds: `sort_order`). */
  projects: ReadonlyArray<{ id: string; group_id?: string | null; sort_order?: number | null }>
  /** Folders' sidebar ranks, the same space as an ungrouped project's `sort_order`. */
  groupRanks: ReadonlyMap<string, number>
}

/**
 * A block's folders with a hub's old folders added: each folder with its members (in
 * their in-folder order), placed among the hub's loose projects as the sidebar had
 * them. A block with nothing yet takes them as they were; otherwise they go after what
 * it has. A folder already there (imported before) is skipped, and a project already in
 * one of the block's folders stays in it.
 */
export function importHubGroups(
  f: ProjectFolders,
  projectIds: readonly string[],
  hub: HubProjectGroups
): ProjectFolders {
  const have = new Set(f.folders.map((x) => x.id))
  const grouped = new Set(f.folders.flatMap((x) => x.projectIds))
  const groupIds = new Set(hub.groups.map((g) => g.id))
  const members = new Map<string, Array<{ id: string; rank: number }>>()
  const top: Array<{ ref: TopLevelEntryRef; rank: number }> = []
  for (const p of hub.projects) {
    const rank = p.sort_order ?? 0
    if (p.group_id && groupIds.has(p.group_id)) {
      const list = members.get(p.group_id) ?? []
      list.push({ id: p.id, rank })
      members.set(p.group_id, list)
    } else {
      top.push({ ref: { kind: 'project', id: p.id }, rank })
    }
  }
  const added: ProjectFolder[] = []
  for (const g of hub.groups) {
    if (have.has(g.id)) continue
    const ids = (members.get(g.id) ?? [])
      .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
      .map((m) => m.id)
      .filter((id) => !grouped.has(id))
    for (const id of ids) grouped.add(id)
    added.push({
      id: g.id,
      name: g.name,
      collapsed: g.collapsed === true || g.collapsed === 1,
      projectIds: ids
    })
    top.push({ ref: { kind: 'group', id: g.id }, rank: hub.groupRanks.get(g.id) ?? 0 })
  }
  if (added.length === 0) return f
  // The same tie-break the sidebar drew them with: folders before projects, then id.
  top.sort(
    (a, b) =>
      a.rank - b.rank || a.ref.kind.localeCompare(b.ref.kind) || a.ref.id.localeCompare(b.ref.id)
  )
  const hubRefs = top.map((t) => t.ref).filter((r) => r.kind === 'group' || !grouped.has(r.id))
  const folders = [...f.folders, ...added]
  const hubIds = new Set(hubRefs.map((r) => r.id))
  const existing = topLevelRefs(f, projectIds).filter(
    (r) => !hubIds.has(r.id) && !grouped.has(r.id)
  )
  const fresh = f.folders.length === 0 && f.order.length === 0
  // A block with nothing placed yet shows them exactly as the sidebar did; one with its
  // own arrangement keeps it and gets them after.
  const refs = fresh ? [...hubRefs, ...existing] : [...existing, ...hubRefs]
  return withOrder(f, folders, refs, projectIds)
}

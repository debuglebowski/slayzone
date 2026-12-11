import type { ArtifactVersion, DiffResult } from '@slayzone/task-artifacts/shared'
import type { ArtifactsSidebarState } from '@slayzone/task-contracts'

export interface ArtifactsPanelHandle {
  selectArtifact: (id: string) => void
  createArtifact: () => void
  toggleSearch: () => void
  /** Show or hide the file tree (⇧⌘X, sent by the page around the panel). Pinned: no tree. */
  toggleSidebar: () => void
  /** Show or hide the file tree (⇧⌘X opening the panel: closed). Pinned: no tree. */
  setSidebarVisible: (visible: boolean) => void
}

export interface ArtifactsPanelProps {
  taskId: string
  isResizing?: boolean
  initialActiveArtifactId?: string | null
  onActiveArtifactIdChange?: (id: string | null) => void
  /** The task's saved sidebar visibility + width (null = defaults). Read at mount. */
  initialSidebarState?: ArtifactsSidebarState | null
  /** A user change to the sidebar (toggle, resize end, reset) — the parent saves it. */
  onSidebarStateChange?: (state: Required<ArtifactsSidebarState>) => void
  /**
   * Fill: the file takes over this panel (no file tree, the header out of the way
   * until the pointer nears the top edge), whichever file it shows. The panel's own
   * setting, saved by the parent with its other state; with no `onFillChange` it is
   * this panel's alone, for this session (a View member).
   */
  fill?: boolean
  onFillChange?: (fill: boolean) => void
  /** Open a URL in the task's in-app browser (⌘-clicked links). */
  onOpenUrl?: (url: string) => void
  /** Share one file with people (T-100). Absent: no Share entry (a hub without login). */
  onShareArtifact?: (artifact: { id: string; title: string }) => void
  /** A View member's panel (T-100): files open and download, nothing changes them. */
  readOnly?: boolean
  /**
   * Show this one artifact only (a task's Artifact panel): no sidebar and no
   * selection of its own — the panel is about this file. Read at mount.
   */
  pinnedArtifactId?: string
  /** "Open in its own panel" on a file (the task opens an Artifact panel). Absent: no entry. */
  onOpenInOwnPanel?: (artifact: { id: string; title: string }) => void
  /** Open another task (a linked entry's own task). Absent: no entry. */
  onOpenTask?: (taskId: string) => void
  /**
   * What `taskId` names: a task (default) or a view's owner id. A view's panel has no
   * links: it neither shows other tasks' entries nor links its own anywhere.
   */
  ownerKind?: 'task' | 'view'
}

export type ArtifactViewMode = 'preview' | 'split' | 'raw'

export interface ViewingVersion {
  version: ArtifactVersion
  content: string
  diff: DiffResult | null
  mode: 'diff' | 'content'
  /** version_num to diff against. undefined = default (latest per IPC). */
  diffAgainst: number | undefined
}

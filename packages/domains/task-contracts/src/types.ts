import type { AgentId, LoopConfig } from '@slayzone/terminal-contracts'
import type { BrowserTabsState } from './browser-tabs'
import type { EditorOpenFilesState } from './editor-open-files'
import type { ArtifactsSidebarState } from './artifacts-sidebar'
import type { TaskLayout } from './layout/types'
import type { TaskIntake } from './triage'
import type { PrPhase, PrStatusCause } from './pr-status'
import type { SnoozeWokeBy } from './snooze'

// Built-in starter statuses used as defaults for new projects.
export const BUILTIN_STATUSES = [
  'inbox',
  'backlog',
  'todo',
  'in_progress',
  'review',
  'done',
  'canceled'
] as const
export const TASK_STATUSES = BUILTIN_STATUSES
export type TaskStatus = string

// Single-source identifier for the "actively being worked on" status.
// Wrap consumers in `isInProgress(task)` so future per-project status mappings
// only need to update this helper.
export const IN_PROGRESS_STATUS = 'in_progress'
export const isInProgress = (status: TaskStatus | undefined | null): boolean =>
  status === IN_PROGRESS_STATUS
export type MergeState = 'uncommitted' | 'conflicts' | 'rebase-conflicts'

export interface MergeContext {
  type: 'merge' | 'rebase'
  sourceBranch: string // branch being merged / rebased
  targetBranch: string // branch being merged INTO / rebased ONTO
}

// --- Provider config (JSON column on tasks table) ---

/** Per-provider config stored as JSON in the provider_config column. Key = AgentId value. */
export interface ProviderConfig {
  [mode: string]: {
    // No session ids: which conversations a task's agents ran (and resume) is the
    // session ledger on the computer running them (robustness plan §9, P0).
    flags?: string
    // A chat mode's settings (robustness plan §9, decision 2): only the chat's
    // computer holds them. Here they are starting values — a template's, seeded at
    // task creation — of a chat no computer holds yet; the hub removes them once
    // its computer has its own. A task update carrying them for a chat a computer
    // owns changes them on that computer.
    chatMode?: string
    chatModel?: string
    chatEffort?: string
    chatCollaboration?: 'default' | 'plan'
    chatFastMode?: boolean
    /** Computer-owned; only a not-yet-moved (legacy) chat still carries it here. */
    chatConversationId?: string | null
  }
}

export function getProviderFlags(cfg: ProviderConfig | undefined | null, mode: string): string {
  return cfg?.[mode]?.flags ?? ''
}

export function setProviderFlags(
  cfg: ProviderConfig | undefined | null,
  mode: string,
  val: string
): ProviderConfig {
  return { ...cfg, [mode]: { ...cfg?.[mode], flags: val } }
}

/** Parse a SQLite `datetime('now')` string ('YYYY-MM-DD HH:MM:SS', UTC, no `Z`)
 *  to epoch-ms. `new Date('YYYY-MM-DD HH:MM:SS')` parses as LOCAL time, so a naive
 *  compare against ISO-8601-`Z` transcript timestamps is off by the host's UTC
 *  offset — the bug this avoids. Returns NaN for unparseable input. */
export function parseSqliteUtc(s: string | null | undefined): number {
  if (!s) return NaN
  // Already ISO with an explicit zone? Trust it. Otherwise treat space-separated
  // SQLite form as UTC by normalizing to 'YYYY-MM-DDTHH:MM:SSZ'.
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z'
  return Date.parse(iso)
}

export interface PanelVisibility extends Record<string, boolean> {
  terminal: boolean
  browser: boolean
  diff: boolean
  settings: boolean
  editor: boolean
  artifacts: boolean
  processes: boolean
}

/**
 * Layout of a single panel — Figma / CSS-grid-track style.
 * - `unit`: `px` = absolute width; `fr` = share of the leftover space after the
 *   static (px/pct) panels; `pct` = percentage of the whole container width.
 * - `min`/`max`: optional clamps with their own unit (`px`, `pct` = % of the
 *   container, `fr` = N × the nominal fr unit). Applied after the size resolves.
 * - `align`: which window edge the panel anchors to. Left-anchored panels pack
 *   from the left, right-anchored from the right; leftover/`fr` fills the middle.
 */
export type PanelUnit = 'px' | 'fr' | 'pct'
export type PanelAlign = 'left' | 'right'
/** A value + unit, used for a panel's min/max bound. */
export interface PanelDimension {
  value: number
  unit: PanelUnit
}
export interface PanelLayout {
  unit: PanelUnit
  value: number
  min?: PanelDimension
  max?: PanelDimension
  align?: PanelAlign
}

/** Coerce a stored bound to PanelDimension; legacy bounds were plain px numbers. */
export function coerceBound(x: unknown): PanelDimension | undefined {
  if (x == null) return undefined
  if (typeof x === 'number') return { value: x, unit: 'px' }
  if (typeof x === 'object') {
    const o = x as Record<string, unknown>
    if (typeof o.value === 'number' && (o.unit === 'px' || o.unit === 'fr' || o.unit === 'pct'))
      return { value: o.value, unit: o.unit }
  }
  return undefined
}

/**
 * Per-task / per-home drag override — size only. `min`/`max`/`align` always come
 * from the global default layout, so dragging only repositions the boundary.
 */
export type PanelSizeOverride = { unit: PanelUnit; value: number }

/** panel_sizes column / home store: runtime-panel-id → size override. */
export type PanelSizes = Record<string, PanelSizeOverride>

/** panel_instance_state column: instance id → that instance's own state (editor files, git tab …). */
export type PanelInstanceState = Record<string, Record<string, unknown>>

export const DEFAULT_PANEL_MIN_WIDTH = 200

// Hardcoded fallback layout per panel, keyed by PanelConfig.order ID. Used when
// the global config has no `layout` entry. Most panels are `fr` (equal share);
// `settings`/`processes` default to a fixed px form width; `kanban` is home-only.
const px = (value: number): PanelDimension => ({ value, unit: 'px' })
const PANEL_LAYOUT_DEFAULTS: Record<string, PanelLayout> = {
  terminal: { unit: 'fr', value: 1, min: px(200), align: 'left' },
  browser: { unit: 'fr', value: 1, min: px(200), align: 'left' },
  editor: { unit: 'fr', value: 1, min: px(250), align: 'left' },
  artifacts: { unit: 'fr', value: 1, min: px(200), align: 'left' },
  git: { unit: 'fr', value: 1, min: px(50), align: 'left' },
  settings: { unit: 'px', value: 440, min: px(200), align: 'left' },
  processes: { unit: 'px', value: 600, min: px(200), align: 'left' },
  kanban: { unit: 'fr', value: 1, min: px(400), align: 'left' }
}

/** Hardcoded fallback layout for a panel, keyed by PanelConfig.order ID. */
export function panelLayoutFallback(orderId: string): PanelLayout {
  return (
    PANEL_LAYOUT_DEFAULTS[orderId] ?? {
      unit: 'fr',
      value: 1,
      min: px(DEFAULT_PANEL_MIN_WIDTH),
      align: 'left'
    }
  )
}

export interface DesktopHandoffPolicy {
  // URL protocol without :// (for example "figma", "slack", "notion")
  protocol: string
  // Optional host/domain guard to avoid overblocking unrelated popup URLs.
  hostScope?: string
}

// Web panel definition (custom or predefined)
export interface WebPanelDefinition {
  id: string // 'web:<uuid>' for custom, 'web:figma' for predefined
  name: string
  baseUrl: string
  shortcut?: string // single letter, e.g. 'm' → Cmd+M
  predefined?: boolean // true = shipped with app (can still be deleted)
  favicon?: string // cached favicon URL
  // Legacy toggle. Prefer handoffProtocol + handoffHostScope.
  blockDesktopHandoff?: boolean
  // Custom protocol to block in encoded desktop-handoff URLs (for example "figma").
  handoffProtocol?: string
  // Optional host/domain guard used when evaluating encoded desktop-handoff URLs.
  handoffHostScope?: string
}

// Which view a panel belongs to
export type PanelView = 'home' | 'task'

// Global panel config (stored in settings table as JSON)
export interface PanelConfig {
  viewEnabled: Partial<Record<PanelView, Record<string, boolean>>>
  webPanels: WebPanelDefinition[]
  deletedPredefined?: string[] // IDs of predefined panels the user removed
  // Unified reorder across home + task views. IDs use settings-modal style:
  // 'terminal', 'browser', 'editor', 'artifacts', 'git', 'settings', 'processes', 'web:*'.
  // 'git' maps to task panel 'diff' and home panel 'git'. Task-only panels are skipped on home.
  order?: string[]
  // Per-panel DEFAULT layout, keyed by PanelConfig.order ID (same id-space as `order`).
  // Absent → hardcoded fallback (see usePanelSizes). Per-task drag overrides the size on top.
  layout?: Record<string, PanelLayout>
}

/** Check if a panel is enabled for a specific view. Defaults to true if not set. */
export function isPanelEnabled(config: PanelConfig, id: string, view: PanelView): boolean {
  return config.viewEnabled?.[view]?.[id] !== false
}

// Per-task URL state (panelId → current URL)
export type WebPanelUrls = Record<string, string>

export const BUILTIN_PANEL_IDS = [
  'terminal',
  'browser',
  'editor',
  'artifacts',
  'diff',
  'settings',
  'processes'
] as const

// IDs used in PanelConfig.order (settings-modal style). 'git' is the shared row that
// maps to 'diff' on task view and 'git' on home view.
export const PANEL_ORDER_IDS = [
  'terminal',
  'browser',
  'editor',
  'artifacts',
  'git',
  'settings',
  'processes'
] as const
export type PanelOrderId = (typeof PANEL_ORDER_IDS)[number] | `web:${string}`

/** Map a PanelConfig.order ID to its task-view panel ID. */
export function orderIdToTaskId(id: string): string {
  return id === 'git' ? 'diff' : id
}

/** Inverse of orderIdToTaskId: map a task-view panel ID back to its PanelConfig.order ID. */
export function taskIdToOrderId(id: string): string {
  return id === 'diff' ? 'git' : id
}

/** Map a PanelConfig.order ID to its home-view panel ID, or null if task-only. */
export function orderIdToHomeId(id: string): string | null {
  if (id === 'terminal' || id === 'browser' || id === 'artifacts' || id === 'settings') return null
  return id // 'git', 'editor', 'processes', 'web:*'
}

export const PREDEFINED_WEB_PANELS: WebPanelDefinition[] = [
  {
    id: 'web:figma',
    name: 'Figma',
    baseUrl: 'https://figma.com',
    shortcut: 'y',
    predefined: true,
    blockDesktopHandoff: true,
    handoffProtocol: 'figma',
    handoffHostScope: 'figma.com'
  },
  {
    id: 'web:notion',
    name: 'Notion',
    baseUrl: 'https://notion.so',
    shortcut: 'n',
    predefined: true
  },
  {
    id: 'web:github',
    name: 'GitHub',
    baseUrl: 'https://github.com',
    shortcut: 'h',
    predefined: true
  },
  {
    id: 'web:excalidraw',
    name: 'Excalidraw',
    baseUrl: 'https://excalidraw.com',
    shortcut: 'x',
    predefined: true
  },
  {
    id: 'web:monosketch',
    name: 'Monosketch',
    baseUrl: 'https://app.monosketch.io',
    shortcut: 'u',
    predefined: true
  }
]

export const DEFAULT_PANEL_ORDER: string[] = [
  'terminal',
  'browser',
  'editor',
  'artifacts',
  'git',
  'settings',
  'processes',
  ...PREDEFINED_WEB_PANELS.map((wp) => wp.id)
]

// Git panel sub-tabs (rendered inside UnifiedGitPanel).
export type GitTabId = 'general' | 'changes' | 'conflicts' | 'worktrees' | 'pr' | 'stash'

export const DEFAULT_GIT_TAB_ORDER: readonly GitTabId[] = [
  'general',
  'changes',
  'stash',
  'worktrees',
  'conflicts',
  'pr'
]

export const GIT_TAB_LABELS: Record<GitTabId, string> = {
  general: 'General',
  changes: 'Diff',
  stash: 'Stash',
  worktrees: 'Worktrees',
  conflicts: 'Conflicts',
  pr: 'Pull request'
}

/** Per-tab enable/disable. Missing key = enabled (default on). */
export type GitTabVisibility = Partial<Record<GitTabId, boolean>>

export function isGitTabEnabled(vis: GitTabVisibility, id: GitTabId): boolean {
  return vis[id] !== false
}

/** Parse persisted `git_tab_visibility` value, tolerating unknown keys. */
export function normalizeGitTabVisibility(raw: string | null | undefined): GitTabVisibility {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: GitTabVisibility = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k in GIT_TAB_LABELS && typeof v === 'boolean') out[k as GitTabId] = v
    }
    return out
  } catch {
    return {}
  }
}

/** Parse persisted `git_tab_order` value, tolerating unknown/missing ids. */
export function normalizeGitTabOrder(raw: string | null | undefined): GitTabId[] {
  const fallback = [...DEFAULT_GIT_TAB_ORDER]
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return fallback
    const seen = new Set<GitTabId>()
    const out: GitTabId[] = []
    for (const v of parsed) {
      if (typeof v === 'string' && v in GIT_TAB_LABELS && !seen.has(v as GitTabId)) {
        seen.add(v as GitTabId)
        out.push(v as GitTabId)
      }
    }
    for (const id of DEFAULT_GIT_TAB_ORDER) if (!seen.has(id)) out.push(id)
    return out
  } catch {
    return fallback
  }
}

export const DEFAULT_PANEL_CONFIG: PanelConfig = {
  viewEnabled: {
    home: { git: true, editor: true, processes: true, tests: true, automations: true },
    task: {
      ...Object.fromEntries(BUILTIN_PANEL_IDS.map((id) => [id, true])),
      ...Object.fromEntries(PREDEFINED_WEB_PANELS.map((wp) => [wp.id, false]))
    }
  },
  webPanels: [...PREDEFINED_WEB_PANELS],
  order: [...DEFAULT_PANEL_ORDER]
}

// --- Task Artifacts ---

export type RenderMode =
  | 'markdown'
  | 'code'
  | 'html-preview'
  | 'svg-preview'
  | 'mermaid-preview'
  | 'image'
  | 'pdf'
  | 'video'
  | 'audio'
  | 'diff'
  | 'archive'
  | 'font'

/** Maps file extensions → default render mode. Unlisted/no extension defaults to 'markdown'. */
export const EXTENSION_RENDER_MODES: Record<string, RenderMode> = {
  // Markdown
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.markdown': 'markdown',

  // HTML
  '.html': 'html-preview',
  '.htm': 'html-preview',

  // SVG
  '.svg': 'svg-preview',

  // Mermaid
  '.mmd': 'mermaid-preview',
  '.mermaid': 'mermaid-preview',

  // Images
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.avif': 'image',
  '.bmp': 'image',
  '.ico': 'image',
  '.tiff': 'image',
  '.tif': 'image',
  '.heic': 'image',
  '.heif': 'image',

  // PDF
  '.pdf': 'pdf',

  // Video — Chromium's native <video> player; a codec it can't decode is reported in the viewer
  '.mp4': 'video',
  '.m4v': 'video',
  '.mov': 'video',
  '.webm': 'video',

  // Audio — Chromium's native <audio> player
  '.mp3': 'audio',
  '.wav': 'audio',
  '.m4a': 'audio',
  '.aac': 'audio',
  '.ogg': 'audio',
  '.oga': 'audio',
  '.opus': 'audio',
  '.flac': 'audio',

  // Archives — a listing of the entries
  '.zip': 'archive',

  // Fonts — a type specimen
  '.ttf': 'font',
  '.otf': 'font',
  '.woff': 'font',
  '.woff2': 'font',

  // Code — programming languages
  '.ts': 'code',
  '.tsx': 'code',
  '.js': 'code',
  '.jsx': 'code',
  '.mjs': 'code',
  '.cjs': 'code',
  '.py': 'code',
  '.pyw': 'code',
  '.rs': 'code',
  '.go': 'code',
  '.java': 'code',
  '.kt': 'code',
  '.kts': 'code',
  '.c': 'code',
  '.h': 'code',
  '.cpp': 'code',
  '.cc': 'code',
  '.cxx': 'code',
  '.hpp': 'code',
  '.hh': 'code',
  '.cs': 'code',
  '.swift': 'code',
  '.m': 'code',
  '.mm': 'code',
  '.rb': 'code',
  '.php': 'code',
  '.dart': 'code',
  '.lua': 'code',
  '.r': 'code',
  '.scala': 'code',
  '.clj': 'code',
  '.cljs': 'code',
  '.ex': 'code',
  '.exs': 'code',
  '.erl': 'code',
  '.hs': 'code',
  '.ml': 'code',
  '.mli': 'code',
  '.fs': 'code',
  '.fsx': 'code',
  '.zig': 'code',
  '.nim': 'code',
  '.sol': 'code',
  '.vue': 'code',
  '.svelte': 'code',
  '.astro': 'code',

  // Code — shells
  '.sh': 'code',
  '.bash': 'code',
  '.zsh': 'code',
  '.fish': 'code',
  '.ps1': 'code',
  '.bat': 'code',
  '.cmd': 'code',

  // Code — config / data
  '.json': 'code',
  '.jsonc': 'code',
  '.json5': 'code',
  '.yaml': 'code',
  '.yml': 'code',
  '.toml': 'code',
  '.ini': 'code',
  '.cfg': 'code',
  '.conf': 'code',
  '.xml': 'code',
  '.csv': 'code',
  '.tsv': 'code',
  '.env': 'code',

  // Code — styles
  '.css': 'code',
  '.scss': 'code',
  '.sass': 'code',
  '.less': 'code',
  '.styl': 'code',

  // Code — queries / schema
  '.sql': 'code',
  '.graphql': 'code',
  '.gql': 'code',
  '.proto': 'code',

  // Code — build / patch / log
  '.tex': 'code',
  '.diff': 'diff',
  '.patch': 'diff',
  '.log': 'code',

  // Subtitles — shown on a same-named video's player; read as text on their own
  '.srt': 'code',
  '.vtt': 'code'
}

export const RENDER_MODE_INFO: Record<RenderMode, { label: string }> = {
  markdown: { label: 'Rich Text' },
  code: { label: 'Code' },
  'html-preview': { label: 'HTML Preview' },
  'svg-preview': { label: 'SVG Preview' },
  'mermaid-preview': { label: 'Mermaid Preview' },
  image: { label: 'Image' },
  pdf: { label: 'PDF' },
  video: { label: 'Video' },
  audio: { label: 'Audio' },
  diff: { label: 'Diff' },
  archive: { label: 'Archive' },
  font: { label: 'Font' }
}

/** Whether a render mode represents a binary (non-text) artifact. */
export function isBinaryRenderMode(mode: RenderMode): boolean {
  return (
    mode === 'image' ||
    mode === 'pdf' ||
    mode === 'video' ||
    mode === 'audio' ||
    mode === 'archive' ||
    mode === 'font'
  )
}

/** Render modes that support "Download as PDF" conversion. */
export function canExportAsPdf(mode: RenderMode): boolean {
  return (
    mode === 'markdown' ||
    mode === 'code' ||
    mode === 'diff' ||
    mode === 'html-preview' ||
    mode === 'svg-preview' ||
    mode === 'mermaid-preview'
  )
}

/** Render modes that support "Download as PNG" capture. */
export function canExportAsPng(mode: RenderMode): boolean {
  return mode === 'svg-preview' || mode === 'mermaid-preview'
}

/**
 * Render modes that support "Download as HTML" export. A diff exports as its source,
 * line-numbered like code (what it was before it had its own mode).
 */
export function canExportAsHtml(mode: RenderMode): boolean {
  return mode === 'markdown' || mode === 'code' || mode === 'diff' || mode === 'mermaid-preview'
}

/**
 * Zoom ladder for the artifact zoom control (desktop's header, the phone's toolbar), mirroring Chromium's own browser
 * zoom steps so the increments feel native. Stepping walks this list rather than
 * adding a fixed delta — a constant +10% is too coarse at 50% and too fine at
 * 300%.
 */
export const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300]
export const DEFAULT_ZOOM_PCT = 100

/** Nearest ladder step in `dir` from `pct`, clamped at both ends. */
export function stepZoom(pct: number, dir: 1 | -1): number {
  const next =
    dir === 1 ? ZOOM_STEPS.find((s) => s > pct) : [...ZOOM_STEPS].reverse().find((s) => s < pct)
  return next ?? (dir === 1 ? ZOOM_STEPS[ZOOM_STEPS.length - 1] : ZOOM_STEPS[0])
}

/**
 * Whether the surface currently on screen is a *document* — laid-out DOM or an
 * HTML frame — and therefore honors the header's zoom control.
 *
 * The media modes (image / svg / mermaid preview) already ship their own
 * pan-zoom canvas with wheel zoom and fit/full buttons (`MediaView`), so a
 * second zoom control over them would fight the fit-to-host transform. They
 * still qualify in split/raw view, where the visible surface is the CodeMirror
 * source pane. PDF, video, audio, archive and font are excluded outright —
 * Chromium's embedded PDF viewer owns its own zoom UI, the native media players
 * their fullscreen, and the archive listing and font specimen are fixed-size UI.
 */
export function hasZoomableSurface(mode: RenderMode, viewMode: string | null): boolean {
  if (
    mode === 'pdf' ||
    mode === 'image' ||
    mode === 'video' ||
    mode === 'audio' ||
    mode === 'archive' ||
    mode === 'font'
  )
    return false
  // The diff view is virtualized (its own scroller), like the media canvases.
  if (mode === 'svg-preview' || mode === 'mermaid-preview' || mode === 'diff')
    return viewMode !== 'preview'
  return true
}

/** Extract file extension from title (e.g. "notes.md" → ".md"). Empty string if none. */
export function getExtensionFromTitle(title: string): string {
  const dot = title.lastIndexOf('.')
  if (dot <= 0) return ''
  return title.slice(dot).toLowerCase()
}

/** Determine effective render mode: use override if set and valid, else infer from extension. Default 'markdown' for unknown/no extension (artifacts are typically prose). */
export function getEffectiveRenderMode(title: string, override: RenderMode | null): RenderMode {
  if (override && override in RENDER_MODE_INFO) return override
  return EXTENSION_RENDER_MODES[getExtensionFromTitle(title)] ?? 'markdown'
}

/**
 * What owns an artifact or folder (docs/plans/spaces-and-views.md, phase 2): a task, or
 * a view (one user's workspace). A view's artifacts hang off its owner row on the hub
 * (`view_artifact_owners`), whose id stands where a task id would.
 */
export type ArtifactOwnerKind = 'task' | 'view'

export interface TaskArtifact {
  storage?: { computerId: string; available: boolean }

  id: string
  /** The owner's id: the task's, or for a view's artifact its view owner id (`owner_kind`). */
  task_id: string
  /** Absent on a row from a hub older than view artifacts: a task's. */
  owner_kind?: ArtifactOwnerKind
  folder_id: string | null
  title: string
  render_mode: RenderMode | null
  view_mode: string | null
  readability_override: 'compact' | 'normal' | null
  width_override: 'narrow' | 'wide' | null
  /** Document zoom as an integer percent. NULL = 100%. */
  zoom_pct: number | null
  /** Forced color scheme for HTML preview. NULL = no override. */
  html_theme_override: 'light' | 'dark' | null
  language: string | null
  order: number
  created_at: string
  updated_at: string
  current_version_id: string | null
}

export interface CreateArtifactInput {
  taskId: string
  title: string
  folderId?: string | null
  renderMode?: RenderMode
  content?: string
  language?: string | null
}

export interface UpdateArtifactInput {
  id: string
  title?: string
  folderId?: string | null
  renderMode?: RenderMode | null
  viewMode?: string | null
  readabilityOverride?: 'compact' | 'normal' | null
  widthOverride?: 'narrow' | 'wide' | null
  /** Integer percent; null resets to the 100% default. */
  zoomPct?: number | null
  /** Forced color scheme for HTML preview; null clears the override. */
  htmlThemeOverride?: 'light' | 'dark' | null
  content?: string
  language?: string | null
}

export interface ArtifactFolder {
  /** Null while reconnect recovery knows the folder ID but not its original computer. */
  storage?: { computerId: string | null; available: boolean }

  id: string
  /** The owner's id, as {@link TaskArtifact.task_id}. */
  task_id: string
  owner_kind?: ArtifactOwnerKind
  parent_id: string | null
  name: string
  order: number
  created_at: string
}

/**
 * An artifact or folder of another task shown in this task's artifacts — the same
 * entry, live, not a copy (`artifacts.linksByTask`, `task_artifact_links`). The entry
 * stays its own task's: a link grants nothing, so each reader sees only the links to
 * entries they may access. Exactly one of `artifact_id` / `folder_id`.
 */
export interface ArtifactLink {
  id: string
  /** The task that shows the entry. */
  task_id: string
  artifact_id: string | null
  folder_id: string | null
  created_at: string
  /** The task that owns the entry. */
  source_task_id: string
  source_task_title: string
}

/** A task's links with the entries they show (`artifacts.linksByTask`). */
export interface TaskArtifactLinks {
  links: ArtifactLink[]
  /** Each linked artifact, and every artifact inside a linked folder. */
  artifacts: TaskArtifact[]
  /** Each linked folder, and every folder inside one. */
  folders: ArtifactFolder[]
}

export interface CreateArtifactFolderInput {
  taskId: string
  name: string
  parentId?: string | null
}

export interface UpdateArtifactFolderInput {
  id: string
  name?: string
  parentId?: string | null
}

// Per-task commit-graph display config (was settings 'commit_graph:task:<id>').
// `baseBranch` is computed at runtime from git state and never persisted here.
export interface TaskCommitGraphConfig {
  collapsed?: boolean
  showBranches?: boolean
  breakOnTags?: boolean
  breakOnMerges?: boolean
}

/** Who set a task's size estimate: a person, or the task's agent. */
export type TaskSizeEstimateSource = 'user' | 'agent'

export interface Task {
  created_by_automation_id?: string | null
  id: string
  project_id: string
  parent_id: string | null
  title: string
  description: string | null
  description_format: 'html' | 'markdown'
  assignee: string | null
  /** The hub user assigned (T-100); `assignee` is the external system's name. */
  assignee_user_id?: string | null
  /** `private`: its creator and invited people only (T-100). Absent on an older hub. */
  visibility?: 'project' | 'private'
  created_by_user_id?: string | null
  status: TaskStatus
  priority: number // 1-5, default 3
  /**
   * The whole task's size: points on the project's estimate scale (projects-contracts
   * `estimates.ts`); null = not estimated. Optional: an older hub has no column.
   */
  task_size_estimate?: number | null
  /**
   * Who set `task_size_estimate`: a person (`user`) or the task's agent (`agent`,
   * sizing it for SuperSlay's Smart rule). An agent never overwrites a person's. Null:
   * no estimate. Optional: an older hub has no column.
   */
  task_size_estimate_source?: TaskSizeEstimateSource | null
  /**
   * Minutes the agent's next turn takes once you answer its current wait (SuperSlay's
   * Smart rule: Unblocks). Set by the agent (`slay tasks update
   * --next-turn-time-estimate`); as that turn starts the hub moves it to
   * `current_turn_time_estimate_at`. Null: unsaid. Optional: an older hub has no column.
   */
  next_turn_time_estimate_minutes?: number | null
  /**
   * When the main agent's current turn should end (epoch ms): set by the hub as the
   * turn its `next_turn_time_estimate_minutes` was said for starts, or by the agent
   * mid-turn (`--current-turn-time-estimate`); cleared as the turn ends. Null: none
   * stated. Optional: an older hub has no column.
   */
  current_turn_time_estimate_at?: number | null
  /** Share of the whole task done, 0-100 (default 0); 100 once the task is done. */
  task_progress: number
  order: number
  due_date: string | null
  archived_at: string | null
  /** Soft-deletion timestamp; task.get can return Trash rows omitted from the board. */
  deleted_at?: string | null
  // Terminal configuration
  agent_id: AgentId
  /** The task-level owner of the agent role. Legacy tasks address their original tab by task id. */
  main_agent_tab_id?: string | null
  provider_config: ProviderConfig
  terminal_shell: string | null
  // @deprecated — use provider_config[mode].flags
  claude_flags: string
  codex_flags: string
  cursor_flags: string
  gemini_flags: string
  opencode_flags: string
  // Permissions
  dangerously_skip_permissions: boolean
  // Panel visibility (JSON)
  panel_visibility: PanelVisibility | null
  // Panel sizes (JSON) — per-task widths for the split-view panels
  panel_sizes: PanelSizes | null
  /**
   * The applied panel layout (docs/plans/panel-model.md §1.2); null = derived from
   * panel_visibility / panel_sizes (`deriveLayoutFromLegacy`). The hub dual-writes
   * the legacy columns on every layout write. Optional: an older hub has no column.
   */
  panel_layout?: TaskLayout | null
  /** Heavy state of non-primary panel instances, keyed by instance id. */
  panel_instance_state?: PanelInstanceState | null
  // The computer this task's work runs on; null = its project's (v149 column).
  computer_id?: string | null
  // Worktree. The PATHS (worktree, custom working folder) live only on the computer
  // holding the task's work (robustness plan §9, P0; Phase 7): read them with
  // `useTaskPath` / `task.paths`. The hub knows only whether they are set and
  // which computer made the worktree.
  has_worktree: boolean
  worktree_parent_branch: string | null
  /** The computer the worktree was made on; null = the task's computer. */
  worktree_computer_id?: string | null
  // A custom working directory is set (overrides the project folder; a worktree wins).
  has_base_dir: boolean
  browser_url: string | null
  // Browser tabs (JSON)
  browser_tabs: BrowserTabsState | null
  // Web panel URLs (JSON) — per-task persistent URLs for custom/predefined web panels
  web_panel_urls: WebPanelUrls | null
  // Editor panel state (JSON)
  editor_open_files: EditorOpenFilesState | null
  // Diff panel collapsed file keys (JSON array of `${source}:${path}` strings)
  diff_collapsed_files: string[] | null
  // Git panel active sub-tab (persisted per task)
  git_active_tab: GitTabId | null
  // Merge mode
  merge_state: MergeState | null
  merge_context: MergeContext | null
  // Loop mode configuration (JSON)
  loop_config: LoopConfig | null
  // Snooze — task hidden from board until this datetime (ISO 8601). `snooze.ts`.
  snoozed_until: string | null
  /**
   * Why the hub last cleared the task's last "blocked by" link (its blocker got there,
   * `blocker-wait.ts`); null = it did not. Optional: an older hub has no column.
   */
  unblocked_by?: SnoozeWokeBy | null
  /**
   * Blocked on several tasks: unblocked once all got there, or the first one does
   * (`blocker-wait.ts`). Optional: an older hub has no column (all).
   */
  blocker_match?: 'all' | 'any'
  /**
   * The task this one duplicates (triage "Mark duplicate"); null = none. Optional: an
   * older hub has no column.
   */
  duplicate_of_id?: string | null
  // Temporary task (ephemeral terminal tab, deleted on close)
  is_temporary: boolean
  // Standalone blocked flag (independent of task_dependencies)
  is_blocked: boolean
  blocked_comment: string | null
  /**
   * When a block by hand comes back on its own (ISO): the hub lifts it then, as a
   * "blocked by" link clearing (`blocker-wait.ts`). Null: until unblocked. Optional: an
   * older hub has no column.
   */
  blocked_until?: string | null
  // Pull request
  pr_url: string | null
  /** The issue the task works on (an issue tracker URL). Optional: an older hub has no column. */
  issue_url?: string | null
  /**
   * The phase of the task's PR as the hub last saw it (pr-status.ts): the card shows
   * ✅ for approved and a flag for closed unmerged. Null = none seen. Optional: an
   * older hub has no column.
   */
  pr_state?: PrPhase | null
  // Active artifact selection (persisted across task switches)
  active_artifact_id: string | null
  // Artifacts panel sidebar visibility + width (JSON, persisted per task)
  artifacts_sidebar: ArtifactsSidebarState | null
  // Multi-repo: folder name of the child repo this task is scoped to
  repo_name: string | null
  // External link (populated via JOIN)
  linear_url: string | null
  // UNREAD flag (the name predates the split from `acknowledged`) — drives the amber
  // "Unread" dot/badge only; it does NOT decide the task's agent group (see
  // `agentGroup`, agent-group.ts). Set automatically when an agent PTY transitions
  // running → idle|error after a user turn, OR manually via the task context menu
  // ("Mark as unread"). Cleared by "Acknowledge" (task header / context menu), or
  // when the user navigates into the task (makes it the active tab), NOT while it
  // merely stays active, so a manual "Mark as unread" persists until the next open.
  needs_attention: boolean
  /**
   * The user acknowledged the task's stopped main agent: the task sits in "Idle"
   * instead of "Needs you" (`agentGroup`). Set by "Acknowledge"; cleared by the hub
   * when the main agent starts a new user turn (→ running), so its next stop needs
   * you again. Optional: an older hub has no column — read it with
   * `isAcknowledged` (absent = NOT unread, how the column was backfilled).
   */
  acknowledged?: boolean
  /**
   * A new task nobody touched yet: created unacknowledged (so in Needs you), and
   * neither acknowledged since nor a real turn of its main agent run. It has nothing
   * to read (never unread for it), tells no phone, and SuperSlay names it "New". Set
   * by the hub at create, cleared by it; never sent by a client. Optional: an older
   * hub has no column (absent: not untouched). Accepting a task from triage sets it
   * again (`accepted_at`).
   */
  untouched?: boolean
  /**
   * Epoch ms the task was last accepted from triage (null: never). Accepting makes it
   * new again (unacknowledged, untouched: into Needs you); its "New" wait counts from
   * here. Set by the hub's triage op, never sent by a client. Optional: an older hub
   * has no column.
   */
  accepted_at?: number | null
  /**
   * Epoch ms `needs_attention` last turned on (the sidebar's "Needs you" lists the
   * newest on top and shows its age); null while the flag is off. Set by the hub
   * with the flag, never sent by a client. Optional: an older hub has no column.
   */
  needs_attention_at?: number | null
  /**
   * Epoch ms the task's main agent entered its current state (running, idle, stopped):
   * the time a sidebar row shows. Stamped by the hub on each change, never sent by a
   * client; null until its next change. Optional: an older hub has no column.
   */
  agent_state_at?: number | null
  // True once user dismisses the dev-server URL toast for this task — toast never
  // reappears for the task again.
  dev_url_toast_dismissed: boolean
  // Epoch ms of last user→agent or agent→user interaction. Bumped from
  // chat-event user-messages and recorded agent turns; null until first event.
  last_interaction_at: number | null
  // Tree-view: task pinned to top of the sidebar tree (was viewState.treePinnedTaskIds)
  pinned: boolean
  // Tree-view: ordering among pinned tasks, ascending (was treePinnedTaskIds array index)
  pin_order: number
  // Tree-view: sub-tasks collapsed/hidden in the sidebar (was viewState.treeCollapsedTaskIds)
  tree_collapsed: boolean
  // Per-task commit-graph display config JSON (was settings 'commit_graph:task:<id>')
  commit_graph_config: TaskCommitGraphConfig | null
  created_at: string
  updated_at: string
}

export interface TaskDependency {
  task_id: string
  blocks_task_id: string
}

export interface CreateTaskDraft {
  projectId?: string
  title?: string
  description?: string
  status?: TaskStatus
  priority?: number
  dueDate?: string | null
}

export interface CreateTaskInput {
  projectId: string
  title: string
  description?: string
  assignee?: string | null
  /** The hub user assigned: the project's owner or a member (T-100). */
  assigneeUserId?: string | null
  status?: string
  priority?: number
  /** The task's size: points on the project's scale (`taskSizeEstimateSchema`). */
  taskSizeEstimate?: number | null
  /** Who sets `taskSizeEstimate`; absent: a person. */
  taskSizeEstimateBy?: TaskSizeEstimateSource
  dueDate?: string
  agentId?: AgentId
  claudeFlags?: string
  codexFlags?: string
  cursorFlags?: string
  geminiFlags?: string
  opencodeFlags?: string
  parentId?: string
  isTemporary?: boolean
  repoName?: string | null
  templateId?: string
  /**
   * Identity of this task in the system it came from (an issue key, a PR number).
   * Written BY the insert, not by a follow-up UPDATE — the pair is half of the
   * `(project_id, external_provider, external_id)` unique index, so a task must
   * never exist in a state where its external identity is not yet recorded.
   */
  externalId?: string | null
  /** The system `externalId` belongs to. Only meaningful alongside one. */
  externalProvider?: string | null
  /**
   * Where the create comes from, for where it lands when it names no status
   * (`intakeStatus`, triage.ts). Absent: the board. The REST create (the CLI) and MCP
   * say `external`; a teammate's create on a shared hub counts as `external` too.
   */
  intake?: TaskIntake
  /**
   * The caller opens the task as soon as it is created (scratch terminal, "Create and
   * open"). Lets the create hand the project's warm agent to it: the task then gets
   * the id that agent booted with. Renderer-only — deliberately not in
   * `CreateTaskInputSchema`, since no REST or MCP caller opens what it creates.
   */
  openAfterCreate?: boolean
  /**
   * The layout the creating user starts new tasks from (their `task_layouts`
   * default, resolved by the client). A template's layout wins over it. Renderer-
   * only, like `openAfterCreate`; an older hub ignores it.
   */
  defaultPanelLayout?: TaskLayout | null
  /**
   * The pull request the task is about, linked at birth (`pr_url`): a task made from
   * a PR (the review inbox's New task). Renderer-only, like `openAfterCreate`; an
   * older hub ignores it.
   */
  prUrl?: string | null
  /**
   * An EXISTING branch the task's worktree checks out (a PR's head), made at birth in
   * place of the auto-created one (whatever the auto-worktree setting says). Best
   * effort, like auto-creation: no computer, or git refusing (the branch not fetched),
   * leaves the task without a worktree. Renderer-only; an older hub ignores it.
   */
  worktreeBranch?: string
}

export interface UpdateTaskInput {
  id: string
  title?: string
  description?: string | null
  assignee?: string | null
  /** A hub user assigned to the task (T-100). Null clears it. */
  assigneeUserId?: string | null
  status?: string
  priority?: number
  /** `task_size_estimate`: points on the project's scale (`taskSizeEstimateSchema`); null clears. */
  taskSizeEstimate?: number | null
  /**
   * Who sets `taskSizeEstimate`; absent: a person. An agent's (`agent`) is dropped while
   * the task has a person's estimate.
   */
  taskSizeEstimateBy?: TaskSizeEstimateSource
  /** `next_turn_time_estimate_minutes` (1 – 1440); null clears. */
  nextTurnTimeEstimateMinutes?: number | null
  /** Minutes from now the current turn should end (1 – 1440): sets `current_turn_time_estimate_at`; null clears. */
  currentTurnTimeEstimateMinutes?: number | null
  /** `current_turn_time_estimate_at` (epoch ms); null clears. The hub's own (attention rules), not an API field. */
  currentTurnTimeEstimateAt?: number | null
  /** `task_progress`, 0-100. */
  taskProgress?: number
  dueDate?: string | null
  projectId?: string
  // Terminal config
  agentId?: AgentId
  providerConfig?: ProviderConfig
  terminalShell?: string | null
  // @deprecated — use providerConfig
  claudeFlags?: string
  codexFlags?: string
  cursorFlags?: string
  geminiFlags?: string
  opencodeFlags?: string
  // Panel visibility
  panelVisibility?: PanelVisibility | null
  // Panel sizes
  panelSizes?: PanelSizes | null
  /**
   * The panel layout. Also rewrites panel_visibility / panel_sizes from it
   * (`projectToLegacy`); null = back to the derived layout. A legacy-only write
   * (panelVisibility / panelSizes) updates a stored layout (`applyLegacyWrite`).
   */
  panelLayout?: TaskLayout | null
  panelInstanceState?: PanelInstanceState | null
  // Worktree
  worktreePath?: string | null
  worktreeParentBranch?: string | null
  // Custom working directory
  baseDir?: string | null
  browserUrl?: string | null
  // Browser tabs
  browserTabs?: BrowserTabsState | null
  // Web panel URLs
  webPanelUrls?: WebPanelUrls | null
  // Editor state
  editorOpenFiles?: EditorOpenFilesState | null
  diffCollapsedFiles?: string[] | null
  // Git panel active sub-tab
  gitActiveTab?: GitTabId | null
  // Merge mode
  mergeState?: MergeState | null
  mergeContext?: MergeContext | null
  // Loop mode
  loopConfig?: LoopConfig | null
  // Snooze. Writing either field replaces the whole snooze (`snoozeOfWrite`):
  // `snoozedUntil: null` alone unsnoozes any snooze.
  snoozedUntil?: string | null
  /** The task this one duplicates (must exist, not itself); null clears the link. */
  duplicateOfId?: string | null
  // Pull request
  prUrl?: string | null
  /** The issue the task works on; null unlinks it. */
  issueUrl?: string | null
  /** The task's PR phase (hub PR watcher only). A changed `prUrl` clears it. */
  prState?: PrPhase | null
  /**
   * Why `status` changes, when not by someone's hand: the history entry reads
   * "Moved by PR #N". Server-only (hub PR watcher); not in the API schema.
   */
  statusCause?: PrStatusCause
  // Temporary task
  isTemporary?: boolean
  // Blocked
  isBlocked?: boolean
  blockedComment?: string | null
  /** When the block by hand lifts (ISO); null: until unblocked. Unblocking clears it. */
  blockedUntil?: string | null
  // Active artifact
  activeArtifactId?: string | null
  artifactsSidebar?: ArtifactsSidebarState | null
  // Multi-repo
  repoName?: string | null
  // Reparent: undefined = no change, null = detach to root, string = new parent id
  parentId?: string | null
  // Unread flag `needs_attention` (true = set, false = clear)
  needsAttention?: boolean
  // `acknowledged` (true = the user acknowledged the stopped agent, false = clear)
  acknowledged?: boolean
  /**
   * Clear `untouched` (the main agent ran a real turn). Server-only (the hub's
   * attention handler); not in the API schema. Acknowledging clears it as well.
   */
  untouched?: false
  /**
   * Accepted from triage: the task becomes new again — unacknowledged and untouched
   * (into Needs you), `accepted_at` stamped now. Server-only (the hub's triage op); not
   * in the API schema.
   */
  acceptedFromTriage?: true
  // Persisted dismissal of the dev-server URL detected toast (per task)
  devUrlToastDismissed?: boolean
  // Tree-view: pinned to top of sidebar tree
  pinned?: boolean
  // Tree-view: ordering among pinned tasks
  pinOrder?: number
  // Tree-view: sub-tasks collapsed in sidebar
  treeCollapsed?: boolean
  // Per-task commit-graph display config (null clears it)
  commitGraphConfig?: TaskCommitGraphConfig | null
}

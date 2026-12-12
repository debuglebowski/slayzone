import { createContext, useContext } from 'react'

export interface BrowserDeviceDefaults {
  desktop: { enabled: boolean; width: number; height: number }
  tablet: { enabled: boolean; width: number; height: number }
  mobile: { enabled: boolean; width: number; height: number }
}

/**
 * macOS: which Option key(s) send Meta (ESC prefix) to the terminal instead of
 * composing a character. Ghostty's `macos-option-as-alt` model plus its
 * zero-config default: 'auto' = Meta on US-shaped layouts, compose wherever the
 * layout puts its own character on Option (Option+2 = @ on Swedish).
 */
export type TerminalOptionAsMeta = 'auto' | 'both' | 'left' | 'right' | 'none'

export function parseTerminalOptionAsMeta(value: string | undefined): TerminalOptionAsMeta {
  return value === 'both' || value === 'left' || value === 'right' || value === 'none'
    ? value
    : 'auto'
}

/** Answer-threads side panel width bounds, px. */
export const CHAT_THREADS_DEFAULT_WIDTH = 410
export const CHAT_THREADS_MIN_WIDTH = 280
export const CHAT_THREADS_MAX_WIDTH = 1200

export function clampChatThreadsWidth(value: number): number {
  if (!Number.isFinite(value)) return CHAT_THREADS_DEFAULT_WIDTH
  return Math.round(Math.min(CHAT_THREADS_MAX_WIDTH, Math.max(CHAT_THREADS_MIN_WIDTH, value)))
}

/** How the main view animates in when you switch tabs or step back/forward. */
export type ViewSwitchAnimation = 'off' | 'slide' | 'settle' | 'crossfade'
export const VIEW_SWITCH_ANIMATIONS: readonly ViewSwitchAnimation[] = [
  'off',
  'slide',
  'settle',
  'crossfade'
]

export interface AppearanceSettings {
  terminalFontSize: number
  editorFontSize: number
  reduceMotion: boolean
  viewSwitchAnimation: ViewSwitchAnimation
  colorTintsEnabled: boolean
  /**
   * The locale dates and times format in (`@slayzone/date-format`'s app-wide value):
   * this computer's region, or Settings › Date & time format. undefined = the
   * runtime default. A reader re-renders when it changes.
   */
  dateLocale: string | undefined
  // Editor
  editorWordWrap: 'on' | 'off'
  editorTabSize: 2 | 4
  editorIndentTabs: boolean
  editorRenderWhitespace: 'none' | 'all'
  // Terminal
  terminalFontFamily: string
  terminalScrollback: number
  /**
   * Force the DOM-based xterm renderer instead of the WebGL renderer.
   *
   * Default false (WebGL on). Set true to permanently opt out of WebGL for
   * users repeatedly hit by atlas-scramble / context-loss issues — bypasses
   * the auto-detector's session-scoped fallback so the DOM renderer is
   * picked on every fresh terminal in this session and every future one.
   */
  terminalForceCompatibilityRenderer: boolean
  terminalOptionAsMeta: TerminalOptionAsMeta
  // Diff
  diffContextLines: '0' | '3' | '5' | 'all'
  diffIgnoreWhitespace: boolean
  diffContinuousFlow: boolean
  diffTreeCollapsed: boolean
  diffSideBySide: boolean
  diffWrap: boolean
  /** The PR panel's own view state (`pr_view`, JSON). */
  prView: PrViewPrefs
  // Browser
  browserDefaultZoom: number
  browserDefaultUrl: string
  browserDeviceDefaults: BrowserDeviceDefaults | null
  // Editor
  notesFontFamily: 'sans' | 'mono'
  notesReadability: 'compact' | 'normal'
  notesWidth: 'narrow' | 'wide'
  notesCheckedHighlight: boolean
  notesShowToolbar: boolean
  notesSpellcheck: boolean
  // Chat
  /** Default chat text size, px (`chat_font_size`; unset follows the terminal's).
   *  A chat tab may override it (`terminal_tabs.chat_font_size`). */
  chatFontSize: number
  chatToolVisibility: 'all' | 'recent' | 'errors' | 'none'
  chatShowThinking: boolean
  chatWrapCode: boolean
  chatCompactSpacing: boolean
  chatAutoScroll: boolean
  chatWidth: 'narrow' | 'wide'
  /** Answer-threads side panel width, px. */
  chatThreadsWidth: number
  chatShowTools: boolean
  chatShowLastMessageTools: boolean
  chatShowToolCallSummary: boolean
  chatShowLatestToolCall: boolean
  chatFinalOnly: boolean
  chatShowActivities: boolean
  chatPreviewLatestActivity: boolean
  chatShowActivityMessages: boolean
  chatShowActivityTools: boolean
  /** A turn's messages are rows of their own; only the work between them folds (`chat_show_messages_outside_activities`). */
  chatShowMessagesOutsideActivities: boolean
  chatFileEditsOpenByDefault: boolean
  chatShowMessageMeta: boolean
  /** A chat turn's Artifacts (the cards of what it created) start open (`chat_expand_artifacts`). */
  chatExpandArtifacts: boolean
  /** An artifact a chat agent creates also opens in the artifact panel (`chat_open_artifact_panel`). */
  chatOpenArtifactPanel: boolean
  // Markdown
  editorMarkdownViewMode: 'rich' | 'split' | 'code'
  editorMinimapEnabled: boolean
  editorTocEnabled: boolean
}

/** The PR panel's remembered view state. */
export interface PrViewPrefs {
  /** Narrow panel: the Details section (status, reviewers, checks, branch) is open. */
  detailsOpen: boolean
  descriptionOpen: boolean
  activityOpen: boolean
  /** Diff tab: the file list beside the stacked files. */
  fileList: boolean
  fileListMode: 'flat' | 'tree'
  fileGrouping: 'none' | 'kind'
  fileOrder: 'path' | 'changes'
  /** +/- counts in the file list. */
  fileCounts: boolean
  minimizeGenerated: boolean
  minimizeTests: boolean
  hideViewed: boolean
}

export const PR_VIEW_DEFAULTS: PrViewPrefs = {
  detailsOpen: true,
  descriptionOpen: true,
  activityOpen: true,
  fileList: false,
  fileListMode: 'flat',
  fileGrouping: 'none',
  fileOrder: 'path',
  fileCounts: true,
  minimizeGenerated: true,
  minimizeTests: false,
  hideViewed: false
}

/** Saved `pr_view` JSON → prefs; unknown or mistyped fields fall back to defaults. */
export function parsePrViewPrefs(raw: string | undefined | null): PrViewPrefs {
  if (!raw) return PR_VIEW_DEFAULTS
  let saved: Record<string, unknown>
  try {
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object') return PR_VIEW_DEFAULTS
    saved = v as Record<string, unknown>
  } catch {
    return PR_VIEW_DEFAULTS
  }
  const out = { ...PR_VIEW_DEFAULTS } as Record<string, unknown>
  for (const [k, def] of Object.entries(PR_VIEW_DEFAULTS)) {
    const v = saved[k]
    if (typeof def === 'boolean' && typeof v === 'boolean') out[k] = v
  }
  const pick = <K extends keyof PrViewPrefs>(k: K, allowed: readonly PrViewPrefs[K][]) => {
    if (allowed.includes(saved[k] as PrViewPrefs[K])) out[k] = saved[k]
  }
  pick('fileListMode', ['flat', 'tree'])
  pick('fileGrouping', ['none', 'kind'])
  pick('fileOrder', ['path', 'changes'])
  return out as unknown as PrViewPrefs
}

export const appearanceDefaults: AppearanceSettings = {
  terminalFontSize: 13,
  editorFontSize: 13,
  reduceMotion: false,
  viewSwitchAnimation: 'crossfade',
  colorTintsEnabled: true,
  dateLocale: undefined,
  editorWordWrap: 'off',
  editorTabSize: 2,
  editorIndentTabs: false,
  editorRenderWhitespace: 'none',
  terminalFontFamily: 'Menlo, Monaco, "Courier New", monospace',
  terminalScrollback: 2000,
  terminalForceCompatibilityRenderer: false,
  terminalOptionAsMeta: 'auto',
  diffContextLines: '3',
  diffIgnoreWhitespace: false,
  diffContinuousFlow: false,
  diffTreeCollapsed: false,
  diffSideBySide: false,
  diffWrap: false,
  prView: PR_VIEW_DEFAULTS,
  browserDefaultZoom: 100,
  browserDefaultUrl: '',
  browserDeviceDefaults: null,
  notesFontFamily: 'sans',
  notesReadability: 'normal',
  notesWidth: 'narrow',
  notesCheckedHighlight: false,
  notesShowToolbar: false,
  notesSpellcheck: true,
  chatToolVisibility: 'all',
  chatShowThinking: true,
  chatWrapCode: false,
  chatCompactSpacing: false,
  chatAutoScroll: true,
  chatFontSize: 13,
  chatWidth: 'narrow',
  chatThreadsWidth: CHAT_THREADS_DEFAULT_WIDTH,
  chatShowTools: true,
  chatShowLastMessageTools: true,
  chatShowToolCallSummary: true,
  chatShowLatestToolCall: true,
  chatFinalOnly: false,
  chatShowActivities: true,
  chatPreviewLatestActivity: true,
  chatShowActivityMessages: true,
  chatShowActivityTools: true,
  chatShowMessagesOutsideActivities: false,
  chatFileEditsOpenByDefault: true,
  chatShowMessageMeta: true,
  chatExpandArtifacts: true,
  chatOpenArtifactPanel: false,
  editorMarkdownViewMode: 'rich',
  editorMinimapEnabled: false,
  editorTocEnabled: false
}

export const AppearanceContext = createContext<AppearanceSettings>(appearanceDefaults)

export function useAppearance(): AppearanceSettings {
  return useContext(AppearanceContext)
}

/**
 * Persists one appearance setting. Bound by `AppearanceProvider` to the SAME hub
 * it reads the appearance from, so a write lands where the read comes from —
 * even when called inside a remote project's `<HubScope>`, where an ambient
 * `useTRPC()` would write to the remote hub while the appearance stays local.
 * Resolves once the value is saved and the appearance has picked it up.
 */
export type SetAppearanceSetting = (key: string, value: string) => Promise<void>

const missingProvider: SetAppearanceSetting = (key) =>
  Promise.reject(new Error(`setAppearanceSetting('${key}') called outside AppearanceProvider`))

export const SetAppearanceSettingContext = createContext<SetAppearanceSetting>(missingProvider)

/** The writer for appearance settings (`chat_*`, `diff_*`, `editor_*`, `notes_*`, `terminal_font_size`, …). */
export function useSetAppearanceSetting(): SetAppearanceSetting {
  return useContext(SetAppearanceSettingContext)
}

// Utilities
export { cn } from './utils'
export { HIDDEN_PANE_CLASS } from './hidden-pane'
export { safeRandomUUID, safeClipboardWriteText, safeClipboardReadText } from './secure-context'
export { isModalDialogOpen } from './is-modal-dialog-open'
export { withModalGuard } from './with-modal-guard'
export { useGuardedHotkeys } from './useGuardedHotkeys'
export {
  shortcutDefinitions,
  resolveShortcutKeys,
  formatKeysForDisplay,
  withShortcut,
  toElectronAccelerator,
  matchesShortcut,
  yieldsToText,
  isPrimaryModifier,
  detectPlatform,
  SCOPE_PRIORITY,
  registry,
  scopeTracker,
  getBlockedWebPanelKeys,
  webPanelShortcutKeys,
  type ShortcutDefinition,
  type ShortcutScope
} from './shortcut-definitions'
export {
  useShortcutStore,
  setShortcutBackend,
  type ShortcutBackend
} from './useShortcutStore'
export { useShortcutDisplay } from './useShortcutDisplay'
export { useShortcutAction } from './useShortcutAction'
export { KeyRecorder, type KeyRecorderProps } from './KeyRecorder'
export { projectColorBg, type ProjectColorVariant } from './project-color'
export {
  useAppearance,
  AppearanceContext,
  useSetAppearanceSetting,
  SetAppearanceSettingContext,
  type SetAppearanceSetting,
  appearanceDefaults,
  parseTerminalOptionAsMeta,
  parsePrViewPrefs,
  PR_VIEW_DEFAULTS,
  type PrViewPrefs,
  clampChatThreadsWidth,
  CHAT_THREADS_DEFAULT_WIDTH,
  CHAT_THREADS_MIN_WIDTH,
  CHAT_THREADS_MAX_WIDTH,
  VIEW_SWITCH_ANIMATIONS,
  type ViewSwitchAnimation,
  type AppearanceSettings,
  type TerminalOptionAsMeta,
  type BrowserDeviceDefaults
} from './AppearanceContext'
export { useTheme, ThemeContext, type ThemeContextValue } from './ThemeContext'
export { getTerminalStateStyle, type TerminalStateStyle } from './terminal-state'
export { TerminalProgressDot, type TerminalProgressDotProps } from './terminal-progress-dot'
export { BackgroundWorkMarker, UNREAD_MARK_LABEL, UnreadMark } from './task-row-marks'
export {
  getTaskStatusStyle,
  getColumnStatusStyle,
  buildStatusOptions,
  TASK_STATUS_ORDER,
  taskStatusOptions,
  type TaskStatusStyle,
  type ColumnStatusConfig,
  type StatusOption
} from './task-status'
export { focusOwnsUndoKey } from './undo-key-target'
export { isTextEntryElement } from './text-entry-focus'
export { useStableCallback } from './use-stable-callback'
export { useLagWhileHidden } from './use-lag-while-hidden'
export {
  usePaletteCommandStore,
  usePublishPaletteCommands,
  usePaletteContribution,
  flattenPaletteCommands,
  type FlatPaletteCommand,
  type PaletteCommand,
  type PaletteIcon,
  type PalettePage,
  type PaletteListPage,
  type PalettePromptPage,
  type PaletteScope
} from './palette-commands'
export {
  useStablePoll,
  type UseStablePollOptions,
  type UseStablePollResult
} from './use-stable-poll'
export {
  useDocumentVisibility,
  useVisibleInterval,
  type UseVisibleIntervalOptions
} from './use-document-visibility'
export { useNow, type UseNowOptions } from './use-now'
export { FLASH_MS, flashElement } from './flash'
export { depsChanged, useDepsChanged } from './use-deps-changed'

// Components
export * from './alert-dialog'
export * from './button'
export * from './icon-button'
export * from './calendar'
export * from './card'
export * from './checkbox'
export * from './collapsible'
export * from './color-picker'
export * from './command'
export * from './context-menu'
export * from './dialog'
export { MountWhenOpened } from './mount-when-opened'
export { lazyWithPreload, preloadOnIdle, type PreloadableLazy } from './lazy-with-preload'
export * from './diff-view'
export * from './dropdown-menu'
export * from './menu-kit'
export * from './form'
export * from './input'
export * from './label'
export * from './popover'
export * from './hover-card'
export * from './progress-ring'
export * from './select'
export * from './segmented-control'
export * from './slot-portal'
export * from './separator'
export * from './slider'
export * from './split-button'
export * from './sheet'
export * from './sidebar'
export * from './skeleton'
export * from './switch'
export * from './settings-layout'
export * from './tabs'
export * from './panel-toggle'
export * from './panel-menu'
export * from './horizontal-sortable'
export * from './pin-toggle'
export * from './zoom-stepper'
export * from './experimental-note'
export * from './multi-select'
export * from './file-tree'
export * from './textarea'
export * from './tooltip'
export * from './icon-tip'
export * from './agent-mode-pill'
export * from './agent-model-pill'
export * from './agent-effort-pill'
export * from './agent-collaboration-pill'

// Toast
export { Toaster, toast, ToastDetails, summarizeToastText, onToastShown } from './toast'
export type { ShownToast, ToastType } from './toast'

// Themes: the presets are `@slayzone/theme-tokens` data (DOM-free, shared with the
// mobile app), re-exported here; painting them as CSS variables is ui's own.
export {
  unifiedThemes,
  getUnifiedTheme,
  getThemeVariant,
  getThemeChrome,
  getThemeTerminalColors,
  getThemeEditorColors,
  type UnifiedThemeDefinition,
  type UnifiedThemeVariant,
  type ChromeColors,
  type TerminalThemeColors,
  type EditorThemeColors
} from '@slayzone/theme-tokens'
export { applyChromeColors, clearChromeColors, getChromeStyleOverrides } from './chrome-css-vars'

// Animations
export * from './DevServerToast'
export * from './UpdateButton'
export * from './UpdateToast'
export { usePresence } from './use-presence'
export * from './priority-icon'
export * from './computer-place-icons'
export * from './loading-pulse-grid'
export * from './loading-dots'
export * from './status-dot'

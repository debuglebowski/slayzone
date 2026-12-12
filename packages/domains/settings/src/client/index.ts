// SettingsView / CliInstallDialog are NOT re-exported here: this barrel is on the
// startup path (theme), and the view (all settings pages) loads lazily via its own
// entries — `@slayzone/settings/client/SettingsView`,
// `@slayzone/settings/client/CliInstallDialog`.
export { ThemeProvider, useTheme } from './ThemeContext'
export { applyTheme } from './apply-theme'
export { readThemeCache, resolveThemeCache } from './theme-cache'
export { AppearanceProvider } from './AppearanceContext'
export { primeDateLocale, getSystemDateLocale } from './date-locale'
export { requestSettingsReopen } from './settings-reopen'
export { useSettingsReopenTab } from './useSettingsReopenTab'
export {
  openSettings,
  openProjectSettings,
  closeSettings,
  installSettingsEventBridge,
  useSettingsViewStore
} from './settings-view-store'
export type { SettingsRoute } from './settings-route'
export { HubIssueBanners } from './HubIssueBanners'
export { useAppearance, type AppearanceSettings } from '@slayzone/ui'
export type { CreateTaskDraft } from '@slayzone/task-contracts'
export {
  APP_BADGE_KEYS,
  APP_BADGE_SOURCES,
  appBadgeProjectKey,
  computeAppBadge,
  parseAppBadgeSettings,
  type AppBadge,
  type AppBadgeScope,
  type AppBadgeSettings,
  type AppBadgeSource,
  type AppBadgeStyle,
  type AppBadgeTask
} from '../shared/app-badge'

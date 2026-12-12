import { useCallback, useEffect, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import { useAppDateLocale } from './date-locale'
import {
  AppearanceContext,
  SetAppearanceSettingContext,
  appearanceDefaults,
  clampChatThreadsWidth,
  parsePrViewPrefs,
  parseTerminalOptionAsMeta,
  VIEW_SWITCH_ANIMATIONS
} from '@slayzone/ui'
import type {
  AppearanceSettings,
  BrowserDeviceDefaults,
  SetAppearanceSetting,
  ViewSwitchAnimation
} from '@slayzone/ui'

function tryParseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

/** The settings snapshot → the appearance values every screen reads. */
function parseAppearance(all: Record<string, string>): AppearanceSettings {
  performance.mark('sz:appearance:start')
  const get = (key: string): string | undefined => all[key]

  const termSize = get('terminal_font_size')
  const editorSize = get('editor_font_size')
  const reduceMotion = get('reduce_motion')
  const colorTints = get('project_color_tints_enabled')
  const wordWrap = get('editor_word_wrap')
  const tabSize = get('editor_tab_size')
  const indentTabs = get('editor_indent_tabs')
  const renderWs = get('editor_render_whitespace')
  const termFamily = get('terminal_font_family')
  const termScrollback = get('terminal_scrollback')
  const termForceCompat = get('terminal_force_compatibility_renderer')
  const termOptionAsMeta = get('terminal_option_as_meta')
  const diffContext = get('diff_context_lines')
  const diffWs = get('diff_ignore_whitespace')
  const diffContinuous = get('diff_continuous_flow')
  const diffTreeColl = get('diff_tree_collapsed')
  const diffSbS = get('diff_side_by_side')
  const diffWrap = get('diff_wrap')
  const browserZoom = get('browser_default_zoom')
  const browserUrl = get('browser_default_url')
  const browserDevices = get('browser_default_devices')
  const notesFontFamily = get('notes_font_family')
  const notesReadability = get('notes_readability')
  const legacyNotesLineSpacing = get('notes_line_spacing')
  const notesWidth = get('notes_width')
  const notesCheckedHighlight = get('notes_checked_highlight')
  const notesShowToolbar = get('notes_show_toolbar')
  const notesSpellcheck = get('notes_spellcheck')
  const chatWidth = get('chat_width')
  const chatShowTools = get('chat_show_tools')
  const chatShowLastMessageTools = get('chat_show_last_message_tools')
  const chatFileEditsOpenByDefault = get('chat_file_edits_open_by_default')
  const savedToolVisibility = get('chat_tool_visibility')
  const chatToolVisibility =
    savedToolVisibility === 'all' ||
    savedToolVisibility === 'recent' ||
    savedToolVisibility === 'errors' ||
    savedToolVisibility === 'none'
      ? savedToolVisibility
      : chatShowTools !== '0'
        ? 'all'
        : chatShowLastMessageTools !== '0'
          ? 'recent'
          : 'none'
  const chatShowMessageMeta = get('chat_show_message_meta')
  const mdViewMode = get('editor_markdown_view_mode')
  const minimapEnabled = get('editor_minimap_enabled')
  const tocEnabled = get('editor_toc_enabled')

  // Until AppearanceProvider's one-shot migration lands, the legacy key stands in.
  const readabilityValue = notesReadability || legacyNotesLineSpacing
  const d = appearanceDefaults
  const terminalFontSize = termSize ? parseInt(termSize, 10) : d.terminalFontSize
  const chatSize = get('chat_font_size')
  const viewSwitch = get('view_switch_animation')
  const settings: AppearanceSettings = {
    terminalFontSize,
    editorFontSize: editorSize ? parseInt(editorSize, 10) : d.editorFontSize,
    reduceMotion: reduceMotion === '1',
    viewSwitchAnimation: VIEW_SWITCH_ANIMATIONS.includes(viewSwitch as ViewSwitchAnimation)
      ? (viewSwitch as ViewSwitchAnimation)
      : d.viewSwitchAnimation,
    colorTintsEnabled: colorTints !== '0',
    dateLocale: undefined,
    editorWordWrap: wordWrap === 'on' ? 'on' : 'off',
    editorTabSize: tabSize === '4' ? 4 : 2,
    editorIndentTabs: indentTabs === '1',
    editorRenderWhitespace: renderWs === 'all' ? 'all' : 'none',
    terminalFontFamily: termFamily || d.terminalFontFamily,
    terminalScrollback: termScrollback ? parseInt(termScrollback, 10) : d.terminalScrollback,
    terminalForceCompatibilityRenderer: termForceCompat === '1',
    terminalOptionAsMeta: parseTerminalOptionAsMeta(termOptionAsMeta),
    diffContextLines:
      diffContext === '0' || diffContext === '5' || diffContext === 'all' ? diffContext : '3',
    diffIgnoreWhitespace: diffWs === '1',
    diffContinuousFlow: diffContinuous === '1',
    diffTreeCollapsed: diffTreeColl === '1',
    diffSideBySide: diffSbS === '1',
    diffWrap: diffWrap === '1',
    prView: parsePrViewPrefs(get('pr_view')),
    browserDefaultZoom: browserZoom ? parseInt(browserZoom, 10) : d.browserDefaultZoom,
    browserDefaultUrl: browserUrl || '',
    browserDeviceDefaults: tryParseJson<BrowserDeviceDefaults | null>(browserDevices, null),
    notesFontFamily: notesFontFamily === 'mono' ? 'mono' : 'sans',
    notesReadability: readabilityValue === 'compact' ? 'compact' : 'normal',
    notesWidth: notesWidth === 'wide' ? 'wide' : 'narrow',
    notesCheckedHighlight: notesCheckedHighlight === '1',
    notesShowToolbar: notesShowToolbar === '1',
    notesSpellcheck: notesSpellcheck !== '0',
    // Chats used the terminal's size before they had their own: unset keeps that.
    chatFontSize: chatSize ? parseInt(chatSize, 10) : terminalFontSize,
    chatWidth: chatWidth === 'wide' ? 'wide' : 'narrow',
    chatThreadsWidth: clampChatThreadsWidth(
      Number(get('chat_threads_width') ?? d.chatThreadsWidth)
    ),
    chatToolVisibility,
    chatShowTools: chatToolVisibility === 'all',
    chatShowLastMessageTools: chatToolVisibility === 'recent',
    chatShowToolCallSummary:
      get('chat_show_tool_call_summary') == null
        ? chatToolVisibility !== 'none'
        : get('chat_show_tool_call_summary') !== '0',
    chatShowLatestToolCall: get('chat_show_latest_tool_call') !== '0',
    chatFinalOnly:
      get('chat_final_only') == null
        ? chatToolVisibility !== 'all'
        : get('chat_final_only') === '1',
    chatShowActivities:
      get('chat_show_activities') == null
        ? get('chat_show_tool_call_summary') == null
          ? chatToolVisibility !== 'none'
          : get('chat_show_tool_call_summary') !== '0'
        : get('chat_show_activities') !== '0',
    chatPreviewLatestActivity:
      (get('chat_preview_latest_activity') ?? get('chat_show_latest_tool_call')) !== '0',
    chatShowActivityMessages:
      get('chat_show_activity_messages') == null
        ? get('chat_final_only') == null
          ? chatToolVisibility === 'all'
          : get('chat_final_only') !== '1'
        : get('chat_show_activity_messages') !== '0',
    chatShowActivityTools: get('chat_show_activity_tools') !== '0',
    chatShowMessagesOutsideActivities: get('chat_show_messages_outside_activities') === '1',
    chatShowThinking: get('chat_show_thinking') !== '0',
    chatWrapCode: get('chat_wrap_code') === '1',
    chatCompactSpacing: get('chat_compact_spacing') === '1',
    chatAutoScroll: get('chat_auto_scroll') !== '0',
    chatFileEditsOpenByDefault: chatFileEditsOpenByDefault !== '0',
    chatShowMessageMeta: chatShowMessageMeta !== '0',
    chatExpandArtifacts: get('chat_expand_artifacts') !== '0',
    chatOpenArtifactPanel: get('chat_open_artifact_panel') === '1',
    editorMarkdownViewMode: mdViewMode === 'split' || mdViewMode === 'code' ? mdViewMode : 'rich',
    editorMinimapEnabled: minimapEnabled === '1',
    editorTocEnabled: tocEnabled === '1'
  }
  performance.mark('sz:appearance:end')
  return settings
}

export function AppearanceProvider({
  settingsRevision,
  children
}: {
  settingsRevision: number
  children: ReactNode
}) {
  const trpc = useTRPC()

  const allSettingsQuery = useQuery(trpc.settings.getAll.queryOptions())
  const { refetch: refetchAllSettings } = allSettingsQuery
  // `mutate` keeps one identity (the mutation result object does not).
  const { mutate: setSetting, mutateAsync: saveSetting } = useMutation(
    trpc.settings.set.mutationOptions()
  )
  const queryClient = useQueryClient()

  // External retriggers (revision bump + the legacy 'sz:settings-changed'
  // CustomEvent fired by other windows/handlers) refetch the settings snapshot.
  useEffect(() => {
    void refetchAllSettings()
  }, [settingsRevision, refetchAllSettings])

  useEffect(() => {
    const handler = (): void => {
      void refetchAllSettings()
    }
    window.addEventListener('sz:settings-changed', handler)
    return () => window.removeEventListener('sz:settings-changed', handler)
  }, [refetchAllSettings])

  const all = allSettingsQuery.data
  // Before `settings`: the children this render reaches format dates in it.
  const dateLocale = useAppDateLocale(all)
  const parsed = useMemo(() => (all ? parseAppearance(all) : appearanceDefaults), [all])
  const settings = useMemo(() => ({ ...parsed, dateLocale }), [parsed, dateLocale])

  // One-shot migration: notes_line_spacing → notes_readability (parseAppearance
  // already reads the legacy value until the new key lands).
  useEffect(() => {
    if (!all || all.notes_readability || !all.notes_line_spacing) return
    setSetting({ key: 'notes_readability', value: all.notes_line_spacing })
    setSetting({ key: 'notes_line_spacing', value: '' })
  }, [all, setSetting])

  // Writes go to THIS provider's hub — the one the appearance is read from — not
  // to whatever hub the caller's ambient `useTRPC()` resolves to (a remote
  // project's task tab sits in that hub's `<HubScope>`).
  const setAppearanceSetting = useCallback<SetAppearanceSetting>(
    (key, value) => {
      // Optimistic: the control flips now; the refetch below settles the truth.
      queryClient.setQueryData(trpc.settings.getAll.queryKey(), (prev) =>
        prev ? { ...prev, [key]: value } : prev
      )
      const settle = (): Promise<void> =>
        refetchAllSettings().then(() => {
          window.dispatchEvent(new CustomEvent('sz:settings-changed'))
        })
      return saveSetting({ key, value }).then(settle, (err: unknown) =>
        settle().then(() => Promise.reject(err))
      )
    },
    [queryClient, trpc, saveSetting, refetchAllSettings]
  )

  return (
    <SetAppearanceSettingContext.Provider value={setAppearanceSetting}>
      <AppearanceContext.Provider value={settings}>{children}</AppearanceContext.Provider>
    </SetAppearanceSettingContext.Provider>
  )
}

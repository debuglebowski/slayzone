import { useState, useMemo } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useTRPC } from '../trpc'
import { Info } from 'lucide-react'
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Switch,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  unifiedThemes,
  getThemeVariant,
  appearanceDefaults,
  VIEW_SWITCH_ANIMATIONS,
  type ViewSwitchAnimation
} from '@slayzone/ui'
import {
  DATE_FORMAT_CHOICES,
  DATE_FORMAT_SETTING_KEY,
  DATE_FORMAT_SYSTEM,
  formatDateTime,
  resolveDateLocale
} from '@slayzone/date-format'
import { useClientSettings } from '@slayzone/transport/client'
import { useTheme } from '../ThemeContext'
import { getSystemDateLocale } from '../date-locale'
import { useTabStore } from '@slayzone/tabs-state'
import { SettingsTabIntro } from './SettingsTabIntro'
import { AppBadgeSettingsCard } from './AppBadgeSettingsCard'
import type { Project } from '@slayzone/projects-contracts'

function SettingLabel({ children, tip }: { children: React.ReactNode; tip: string }) {
  return (
    <span className="text-sm flex items-center gap-1.5">
      {children}
      <Tooltip>
        <TooltipTrigger asChild>
          <Info className="size-3 text-muted-foreground/50 hover:text-muted-foreground shrink-0 cursor-default" />
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs leading-relaxed">
          {tip}
        </TooltipContent>
      </Tooltip>
    </span>
  )
}

function ThemeSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" side="bottom" className="max-h-none">
          {unifiedThemes.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <ThemePreview themeId={value} />
    </div>
  )
}

const SIZE_CHOICES = [10, 11, 12, 13, 14, 15, 16, 18, 20]

type Choice = { value: string; label: string }

const sizeChoices = (extra?: string): Choice[] => {
  const sizes = new Set(SIZE_CHOICES)
  const parsed = extra === undefined ? Number.NaN : Number(extra)
  if (Number.isFinite(parsed) && parsed > 0) sizes.add(parsed)
  return [...sizes].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n}px` }))
}

const MODE_CHOICES: Choice[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light (Beta)' },
  { value: 'system', label: 'System (Beta)' }
]
const FONT_FAMILY_CHOICES: Choice[] = [
  { value: 'sans', label: 'Sans-serif' },
  { value: 'mono', label: 'Monospace' }
]
const READABILITY_CHOICES: Choice[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'compact', label: 'Compact' }
]
const NOTES_WIDTH_CHOICES: Choice[] = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'wide', label: 'Wide' }
]
const CHAT_WIDTH_CHOICES: Choice[] = [
  { value: 'narrow', label: 'Default' },
  { value: 'wide', label: 'Full width' }
]
const ANIMATION_CHOICES: Choice[] = [
  { value: 'off', label: 'Off' },
  { value: 'slide', label: 'Slide' },
  { value: 'settle', label: 'Settle' },
  { value: 'crossfade', label: 'Crossfade' }
]

type SettingsSnapshot = Record<string, string> | null | undefined

/**
 * Pending local writes, tagged with the server snapshot they were made against.
 * A different snapshot object means fresh data arrived, so the writes are dropped
 * and every control shows the server value again.
 */
type LocalWrites = { against: SettingsSnapshot; values: Record<string, string> }

function SettingRow({
  label,
  tip,
  children
}: {
  label: string
  tip: string
  children: React.ReactNode
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6">
      <SettingLabel tip={tip}>{label}</SettingLabel>
      <div className="flex justify-end">{children}</div>
    </div>
  )
}

function ChoiceSelect({
  value,
  choices,
  onPick,
  testId
}: {
  value: string
  choices: Choice[]
  onPick: (value: string) => void
  testId?: string
}) {
  return (
    <Select value={value} onValueChange={onPick}>
      <SelectTrigger className="w-48" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="bottom">
        {choices.map((c) => (
          <SelectItem key={c.value} value={c.value}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * Settings › Date & time format: System (this computer's region) or a region, each
 * with how a date and time read in it ("2026-12-10, 14:05").
 */
function DateFormatSelect({ value, onPick }: { value: string; onPick: (value: string) => void }) {
  const client = useClientSettings()
  const systemLocale = client ? client.systemLocale : getSystemDateLocale()
  const now = new Date()
  const example = (choice: string): string =>
    formatDateTime(now, {
      seconds: false,
      locale: choice === DATE_FORMAT_SYSTEM ? resolveDateLocale(null, systemLocale) : choice
    })
  return (
    <Select value={value} onValueChange={onPick}>
      <SelectTrigger className="w-72" data-testid="settings-date-time-format">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="bottom">
        {DATE_FORMAT_CHOICES.map((c) => (
          <SelectItem key={c.value} value={c.value}>
            <span>{c.label}</span>
            <span className="ml-2 text-muted-foreground tabular-nums">{example(c.value)}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function SettingsCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  )
}

const flag = (on: boolean) => (on ? '1' : '0')

export function AppearanceSettingsTab({ appBadgeProjects }: { appBadgeProjects?: Project[] } = {}) {
  const trpc = useTRPC()
  const theme = useTheme()
  const projectScopedTabs = useTabStore((s) => s.projectScopedTabs)
  const snapshot: SettingsSnapshot = useQuery(trpc.settings.getAll.queryOptions()).data
  const saveSetting = useMutation(trpc.settings.set.mutationOptions())
  const [writes, setWrites] = useState<LocalWrites>({ against: undefined, values: {} })

  const pending = writes.against === snapshot ? writes.values : {}
  const read = (key: string): string | undefined => pending[key] ?? snapshot?.[key]

  const write = (key: string, value: string) => {
    setWrites((prev) => ({
      against: snapshot,
      values: prev.against === snapshot ? { ...prev.values, [key]: value } : { [key]: value }
    }))
    saveSetting.mutate({ key, value })
  }

  const terminalSize = read('terminal_font_size') ?? '13'
  const chatSize = read('chat_font_size') ?? read('terminal_font_size') ?? '13'
  const storedAnimation = read('view_switch_animation')
  const animation: ViewSwitchAnimation =
    storedAnimation !== undefined &&
    (VIEW_SWITCH_ANIMATIONS as readonly string[]).includes(storedAnimation)
      ? (storedAnimation as ViewSwitchAnimation)
      : appearanceDefaults.viewSwitchAnimation

  const switchRow = (key: string, label: string, tip: string, on: boolean) => (
    <SettingRow label={label} tip={tip}>
      <Switch id={key} checked={on} onCheckedChange={(next) => write(key, flag(next))} />
    </SettingRow>
  )

  return (
    <div className="space-y-6">
      <SettingsTabIntro
        title="Appearance"
        description="Control theme visuals, typography, and motion behavior."
      />

      <SettingsCard title="Application">
        <SettingRow label="Mode" tip="Choose between dark, light, or system-matched color scheme">
          <ChoiceSelect
            value={theme.preference}
            choices={MODE_CHOICES}
            onPick={(v) => void theme.setPreference(v as 'dark' | 'light' | 'system')}
          />
        </SettingRow>
        {!theme.splitThemes && (
          <SettingRow
            label="Color theme"
            tip="Color theme for the entire app — terminal, editor, and chrome"
          >
            <ThemeSelect value={theme.themeId} onChange={theme.setThemeId} />
          </SettingRow>
        )}
        <SettingRow
          label="Separate dark/light themes"
          tip="Choose different themes for dark and light mode"
        >
          <Switch checked={theme.splitThemes} onCheckedChange={theme.setSplitThemes} />
        </SettingRow>
        {theme.splitThemes && (
          <>
            <SettingRow label="Dark theme" tip="Theme used when in dark mode">
              <ThemeSelect value={theme.themeIdDark} onChange={theme.setThemeIdDark} />
            </SettingRow>
            <SettingRow label="Light theme" tip="Theme used when in light mode">
              <ThemeSelect value={theme.themeIdLight} onChange={theme.setThemeIdLight} />
            </SettingRow>
          </>
        )}
        <SettingRow
          label="Date & time format"
          tip="How dates and times read across the app. System follows this computer's region (date order, 12- or 24-hour clock)"
        >
          <DateFormatSelect
            value={read(DATE_FORMAT_SETTING_KEY) || DATE_FORMAT_SYSTEM}
            onPick={(v) => write(DATE_FORMAT_SETTING_KEY, v)}
          />
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Terminal">
        <SettingRow label="Font size" tip="Text size in terminal panels">
          <ChoiceSelect
            value={terminalSize}
            choices={sizeChoices()}
            onPick={(v) => write('terminal_font_size', v)}
          />
        </SettingRow>
        <SettingRow
          label="Terminal theme"
          tip="Color theme for terminal panels — defaults to the application theme"
        >
          <OverrideThemeSelect
            value={theme.terminalOverrideThemeId}
            onChange={theme.setTerminalOverrideThemeId}
          />
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Editor & Artifacts">
        <SettingRow label="Font size" tip="Text size in the code and notes editor">
          <ChoiceSelect
            value={read('editor_font_size') ?? '13'}
            choices={sizeChoices()}
            onPick={(v) => write('editor_font_size', v)}
          />
        </SettingRow>
        <SettingRow
          label="Editor theme"
          tip="Color theme for code and notes editors — defaults to the application theme"
        >
          <OverrideThemeSelect
            value={theme.editorOverrideThemeId}
            onChange={theme.setEditorOverrideThemeId}
          />
        </SettingRow>
        <SettingRow label="Font family" tip="Typeface used in the notes editor">
          <ChoiceSelect
            value={read('notes_font_family') ?? 'sans'}
            choices={FONT_FAMILY_CHOICES}
            onPick={(v) => write('notes_font_family', v)}
          />
        </SettingRow>
        <SettingRow
          label="Readability"
          tip="Vertical density of rendered markdown — text size, line height, and vertical padding"
        >
          <ChoiceSelect
            value={read('notes_readability') ?? read('notes_line_spacing') ?? 'normal'}
            choices={READABILITY_CHOICES}
            onPick={(v) => write('notes_readability', v)}
          />
        </SettingRow>
        <SettingRow
          label="Width"
          tip="Horizontal width of rendered markdown — column max-width and horizontal padding"
        >
          <ChoiceSelect
            value={read('notes_width') ?? 'narrow'}
            choices={NOTES_WIDTH_CHOICES}
            onPick={(v) => write('notes_width', v)}
          />
        </SettingRow>
        {switchRow(
          'notes_checked_highlight',
          'Highlight checked items',
          'Visually highlight completed checklist items in notes',
          read('notes_checked_highlight') === '1'
        )}
        {switchRow(
          'notes_show_toolbar',
          'Show formatting toolbar',
          'Display a WYSIWYG formatting toolbar above the notes editor',
          read('notes_show_toolbar') === '1'
        )}
        {switchRow(
          'notes_spellcheck',
          'Spellcheck',
          'Enable browser spellcheck in the notes editor',
          read('notes_spellcheck') !== '0'
        )}
      </SettingsCard>

      <SettingsCard title="Chat">
        <SettingRow label="Width" tip="Horizontal width of agent chat messages">
          <ChoiceSelect
            value={read('chat_width') ?? 'narrow'}
            choices={CHAT_WIDTH_CHOICES}
            onPick={(v) => write('chat_width', v)}
          />
        </SettingRow>
        <SettingRow
          label="Font size"
          tip="Default text size in agent chats. A chat can use its own size from the font size button in its tab bar."
        >
          <ChoiceSelect
            value={chatSize}
            choices={sizeChoices(chatSize)}
            onPick={(v) => write('chat_font_size', v)}
            testId="settings-chat-font-size"
          />
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Other">
        {switchRow(
          'project_color_tints_enabled',
          'Project color tints',
          "Tint the UI with each project's assigned color",
          read('project_color_tints_enabled') !== '0'
        )}
        {switchRow(
          'reduce_motion',
          'Reduce motion',
          'Disable animations throughout the app',
          read('reduce_motion') === '1'
        )}
        <SettingRow
          label="View switch animation"
          tip="How the main view animates in when you switch tabs or go back/forward. Off while Reduce motion is on"
        >
          <ChoiceSelect
            value={animation}
            choices={ANIMATION_CHOICES}
            onPick={(v) => write('view_switch_animation', v)}
            testId="view-switch-animation-select"
          />
        </SettingRow>
        <SettingRow
          label="Project-scoped tabs"
          tip="Only show tabs from the active project in the tab bar"
        >
          <Switch
            checked={projectScopedTabs}
            onCheckedChange={(next) => useTabStore.getState().setProjectScopedTabs(next)}
          />
        </SettingRow>
        {switchRow(
          'show_context_manager',
          'Context Manager',
          'Show the Context Manager button in the tab bar',
          read('show_context_manager') !== '0'
        )}
      </SettingsCard>

      {appBadgeProjects && <AppBadgeSettingsCard projects={appBadgeProjects} />}
    </div>
  )
}

function OverrideThemeSelect({
  value,
  onChange
}: {
  value: string
  onChange: (id: string) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <Select value={value || '_app'} onValueChange={(v) => onChange(v === '_app' ? '' : v)}>
        <SelectTrigger className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" side="bottom" className="max-h-none">
          <SelectItem value="_app">Inherit</SelectItem>
          {unifiedThemes.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value && <ThemePreview themeId={value} />}
    </div>
  )
}

function ThemePreview({ themeId }: { themeId: string }) {
  const variant = useMemo(() => getThemeVariant(themeId, 'dark'), [themeId])
  const bg = variant.terminal.background
  const t = variant.terminal
  const dots = [t.red, t.green, t.yellow, t.blue, t.magenta, t.cyan]
  return (
    <div
      className="flex items-center gap-px rounded px-1.5 py-1 border"
      style={{ backgroundColor: bg }}
    >
      {dots.map((color, i) => (
        <div key={i} className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
      ))}
    </div>
  )
}

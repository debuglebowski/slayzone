import { createElement, useId, useState, type ReactNode } from 'react'
import { GitBranch, Globe, Paperclip, Settings2, Terminal as TerminalIcon } from 'lucide-react'
import type { GitTabId, PanelInstance, SettingsCardId } from '@slayzone/task-contracts'
import {
  artifactIdOf,
  editWebPanel,
  GIT_TAB_LABELS,
  getProviderFlags,
  gitTabsOf,
  isWebPageInstance,
  normalizeWebPageUrl,
  PRIMARY_INSTANCE_IDS,
  SETTINGS_CARD_LABELS,
  SETTINGS_CARDS,
  settingsCardsOf,
  webPageUrlOf
} from '@slayzone/task-contracts'
import type { AgentId } from '@slayzone/terminal-contracts'
import { getModeLabel, getVisibleModes } from '@slayzone/terminal'
import { MODE_ICONS } from '@slayzone/task-terminals'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch
} from '@slayzone/ui'
import { panelTabMeta } from '../layout/panelTabMeta'
import { usePanelConfig } from '../usePanelConfig'
import { useAgentPanelProvider } from './kinds/AgentProviderMenu'
import { PANEL_KINDS, SETTINGS_CARD_ICONS } from './registry'
import { useTaskPageContext } from './TaskPageContext'

const GIT_TABS = Object.keys(GIT_TAB_LABELS) as GitTabId[]

/** The web panel a `web` instance shows (its own id, or `settings.panelId`). */
function webPanelIdOf(instance: PanelInstance): string {
  return typeof instance.settings.panelId === 'string' ? instance.settings.panelId : instance.id
}

/**
 * A panel's settings item in its menu: "Settings…" ("Cards…" for a Settings panel),
 * or null where the kind has none (Browser, Editor, Artifacts, Processes, Terminal).
 * `canEditLayout`: the layout's own panel settings may change (a web panel's live in
 * the app's panel config, the agent's provider on the task).
 */
export function panelSettingsLabel(
  instance: PanelInstance,
  webPanels: readonly { id: string }[],
  canEditLayout: boolean
): string | null {
  switch (instance.kind) {
    case 'agent':
      return 'Settings…'
    case 'web':
      if (isWebPageInstance(instance)) return canEditLayout ? 'Settings…' : null
      return webPanels.some((wp) => wp.id === webPanelIdOf(instance)) ? 'Settings…' : null
    case 'git':
    case 'artifact':
      return canEditLayout ? 'Settings…' : null
    case 'settings':
      return canEditLayout ? 'Cards…' : null
    default:
      return null
  }
}

/**
 * A panel's Settings modal (its menu's Settings…): a form per kind — a web page's
 * URL, a web panel's name/URL/shortcut, the agent's provider and flags, a Git panel's
 * tabs, a Settings panel's cards, an Artifact panel's file — each with the panel's
 * own name. Renders nothing while `instance` is null.
 */
export function PanelSettingsDialog({
  instance,
  onOpenChange,
  onRename
}: {
  instance: PanelInstance | null
  onOpenChange: (open: boolean) => void
  /** Name the panel (blank = named from what it shows). */
  onRename: (instanceId: string, name: string) => void
}): React.JSX.Element {
  return (
    <Dialog open={instance !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="panel-settings-dialog">
        {instance && (
          <PanelSettingsForm
            key={instance.id}
            instance={instance}
            onDone={() => onOpenChange(false)}
            onRename={onRename}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

interface FormProps {
  instance: PanelInstance
  onDone: () => void
  onRename: (instanceId: string, name: string) => void
}

function PanelSettingsForm(props: FormProps): React.JSX.Element | null {
  const { instance } = props
  switch (instance.kind) {
    case 'agent':
      return <AgentForm {...props} />
    case 'web':
      return isWebPageInstance(instance) ? <WebPageForm {...props} /> : <WebPanelForm {...props} />
    case 'git':
      return <GitForm {...props} />
    case 'settings':
      return <CardsForm {...props} />
    case 'artifact':
      return <ArtifactForm {...props} />
    default:
      return null
  }
}

// ── The form's frame ─────────────────────────────────────────────────────────

function SettingsFrame({
  title,
  icon,
  description,
  canSave = true,
  onSave,
  onDone,
  children
}: {
  title: string
  icon: ReactNode
  description?: string
  canSave?: boolean
  /** Apply the form; false keeps the modal open (a field is wrong). */
  onSave: () => boolean | Promise<boolean>
  onDone: () => void
  children: ReactNode
}): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        if (saving) return
        setSaving(true)
        void Promise.resolve(onSave())
          .then((ok) => {
            if (ok) onDone()
          })
          .finally(() => setSaving(false))
      }}
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          {icon}
          {title}
        </DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      <div className="grid gap-4">{children}</div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSave || saving}>
          Save
        </Button>
      </DialogFooter>
    </form>
  )
}

function Field({
  label,
  hint,
  error,
  children
}: {
  label: string
  hint?: string
  error?: string
  /** The control, given its id (the label points at it). */
  children: (id: string) => ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

/** The panel's own name (blank = named from what it shows). */
function useNameField(instance: PanelInstance, webPanels: readonly { id: string; name: string }[]) {
  const { settings } = useTaskPageContext()
  const [name, setName] = useState(instance.name ?? '')
  const placeholder = panelTabMeta(
    { ...instance, name: undefined },
    webPanels,
    settings.artifacts
  ).label
  const field = (
    <Field label="Name">
      {(id) => (
        <Input
          id={id}
          value={name}
          placeholder={placeholder}
          onChange={(e) => setName(e.target.value)}
        />
      )}
    </Field>
  )
  const save = (onRename: FormProps['onRename']): void => {
    if (name.trim() !== (instance.name ?? '')) onRename(instance.id, name)
  }
  return { field, save }
}

function CheckRow({
  label,
  checked,
  onChange,
  icon
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  icon?: ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="font-normal">
        {icon}
        {label}
      </Label>
    </div>
  )
}

/** A pick of `all` (in its order); every one picked is "all" (stored as absent). */
function usePick<T extends string>(all: readonly T[], current: readonly T[] | null) {
  const [picked, setPicked] = useState<ReadonlySet<T>>(new Set(current ?? all))
  const toggle = (id: T, on: boolean): void =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const list = all.filter((id) => picked.has(id))
  return { picked, toggle, list, stored: list.length === all.length ? undefined : list }
}

// ── The kinds ────────────────────────────────────────────────────────────────

function WebPageForm({ instance, onDone, onRename }: FormProps): React.JSX.Element {
  const { panels, web } = useTaskPageContext()
  const name = useNameField(instance, web.enabledWebPanels)
  const [text, setText] = useState(webPageUrlOf(instance) ?? '')
  const [error, setError] = useState<string>()
  return (
    <SettingsFrame
      title="Web page settings"
      icon={<Globe className="size-4 text-info" />}
      onDone={onDone}
      onSave={() => {
        const url = normalizeWebPageUrl(text)
        if (!url) {
          setError("That doesn't look like a web address.")
          return false
        }
        name.save(onRename)
        if (url !== webPageUrlOf(instance)) panels.updateInstanceSettings(instance.id, { url })
        return true
      }}
    >
      {name.field}
      <Field label="URL" error={error}>
        {(id) => (
          <Input
            id={id}
            value={text}
            placeholder="https://example.com"
            aria-invalid={!!error}
            onChange={(e) => {
              setText(e.target.value)
              setError(undefined)
            }}
          />
        )}
      </Field>
    </SettingsFrame>
  )
}

function WebPanelForm({ instance, onDone }: FormProps): React.JSX.Element | null {
  const { config, updateConfig } = usePanelConfig()
  const wp = config.webPanels.find((p) => p.id === webPanelIdOf(instance))
  const [name, setName] = useState(wp?.name ?? '')
  const [url, setUrl] = useState(wp?.baseUrl ?? '')
  const [shortcut, setShortcut] = useState(wp?.shortcut ?? '')
  const [keepLinks, setKeepLinks] = useState(wp?.blockDesktopHandoff === true)
  const [protocol, setProtocol] = useState(wp?.handoffProtocol ?? '')
  const [error, setError] = useState<{ field: string; error: string }>()
  const switchId = useId()
  if (!wp) return null
  const errorOf = (field: string): string | undefined =>
    error?.field === field ? error.error : undefined
  return (
    <SettingsFrame
      title={`${wp.name} settings`}
      icon={<Globe className="size-4 text-info" />}
      description="A web panel: every task has it, so changes apply everywhere."
      onDone={onDone}
      onSave={async () => {
        const result = editWebPanel(config, wp.id, {
          name,
          url,
          shortcut,
          blockDesktopHandoff: keepLinks,
          handoffProtocol: protocol
        })
        if (!result.ok) {
          setError(result)
          return false
        }
        await updateConfig(result.config)
        return true
      }}
    >
      <Field label="Name" error={errorOf('name')}>
        {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="URL" error={errorOf('url')}>
        {(id) => <Input id={id} value={url} onChange={(e) => setUrl(e.target.value)} />}
      </Field>
      <Field label="Shortcut" hint="One letter." error={errorOf('shortcut')}>
        {(id) => (
          <Input
            id={id}
            className="w-20"
            value={shortcut}
            placeholder="None"
            onChange={(e) => setShortcut(e.target.value.slice(-1))}
          />
        )}
      </Field>
      <div className="flex items-start justify-between gap-4">
        <div className="grid gap-1">
          <Label htmlFor={switchId}>Keep links in this panel</Label>
          <span className="text-xs text-muted-foreground">
            Don’t hand app links (figma://, notion://) to the desktop app.
          </span>
        </div>
        <Switch id={switchId} checked={keepLinks} onCheckedChange={setKeepLinks} />
      </div>
      {keepLinks && (
        <Field
          label="Protocol"
          hint="The app links to keep, e.g. figma. Blank: from the URL."
          error={errorOf('protocol')}
        >
          {(id) => (
            <Input
              id={id}
              value={protocol}
              placeholder="figma"
              onChange={(e) => setProtocol(e.target.value)}
            />
          )}
        </Field>
      )}
    </SettingsFrame>
  )
}

function AgentForm({ instance, onDone, onRename }: FormProps): React.JSX.Element {
  const { task, web, agent } = useTaskPageContext()
  const name = useNameField(instance, web.enabledWebPanels)
  const current = useAgentPanelProvider(instance)
  const [provider, setProvider] = useState<AgentId | null>(current)
  // The flags are the task's (its own agent); another agent panel has none of its own.
  const primary = instance.id === PRIMARY_INSTANCE_IDS.agent
  const flagsOf = (mode: AgentId | null): string =>
    mode ? getProviderFlags(task.provider_config, mode) : ''
  const [flags, setFlags] = useState(flagsOf(current))
  const modes = getVisibleModes(agent.modes, current)
  const iconOf = (mode: string) =>
    createElement(MODE_ICONS[mode as AgentId] ?? TerminalIcon, { className: 'size-4' })
  return (
    <SettingsFrame
      title="Agent settings"
      icon={<TerminalIcon className="size-4 text-agent" />}
      description="Used when the agent starts or restarts."
      onDone={onDone}
      onSave={async () => {
        name.save(onRename)
        if (primary && provider) await agent.saveProviderFlags(provider, flags)
        if (provider && provider !== current) await agent.setPanelProvider(instance.id, provider)
        return true
      }}
    >
      {name.field}
      <Field label="Provider">
        {(id) => (
          <Select
            value={provider ?? ''}
            onValueChange={(value) => {
              const mode = value as AgentId
              setProvider(mode)
              // Each provider has its own flags.
              setFlags(flagsOf(mode))
            }}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue placeholder="Agent" />
            </SelectTrigger>
            <SelectContent>
              {modes.map((mode) => (
                <SelectItem key={mode.id} value={mode.id}>
                  <span aria-hidden="true" className="flex">
                    {iconOf(mode.id)}
                  </span>
                  {getModeLabel(mode)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      {primary && (
        <Field label="Flags" hint="Added to the command line when the agent starts.">
          {(id) => (
            <Input
              id={id}
              className="font-mono"
              value={flags}
              placeholder="Flags"
              onChange={(e) => setFlags(e.target.value)}
            />
          )}
        </Field>
      )}
    </SettingsFrame>
  )
}

function GitForm({ instance, onDone, onRename }: FormProps): React.JSX.Element {
  const { panels, web, git } = useTaskPageContext()
  const name = useNameField(instance, web.enabledWebPanels)
  const tabs = usePick(GIT_TABS, gitTabsOf(instance))
  // The tab it opens on: the primary's is the task's, another's its own.
  const primary = instance.id === PRIMARY_INSTANCE_IDS.git
  const own = panels.instanceState.get(instance.id).gitTab as GitTabId | undefined
  const currentTab = primary ? git.gitDefaultTab : (own ?? 'general')
  const [opensOn, setOpensOn] = useState<GitTabId>(currentTab)
  const opens = tabs.list.includes(opensOn) ? opensOn : tabs.list[0]
  return (
    <SettingsFrame
      title="Git settings"
      icon={<GitBranch className="size-4 text-warning" />}
      canSave={tabs.list.length > 0}
      onDone={onDone}
      onSave={() => {
        name.save(onRename)
        const before = gitTabsOf(instance)
        if (JSON.stringify(before ?? undefined) !== JSON.stringify(tabs.stored))
          panels.updateInstanceSettings(instance.id, { gitTabs: tabs.stored })
        if (opens && opens !== currentTab) {
          if (primary) git.handleGitTabChange(opens)
          else panels.instanceState.patch(instance.id, { gitTab: opens })
        }
        return true
      }}
    >
      {name.field}
      <div className="grid gap-2">
        <Label>Tabs</Label>
        <div role="group" aria-label="Tabs" className="grid grid-cols-2 gap-2.5">
          {GIT_TABS.map((tab) => (
            <CheckRow
              key={tab}
              label={GIT_TAB_LABELS[tab]}
              checked={tabs.picked.has(tab)}
              onChange={(on) => tabs.toggle(tab, on)}
            />
          ))}
        </div>
      </div>
      <Field label="Opens on">
        {(id) => (
          <Select value={opens} onValueChange={(v) => setOpensOn(v as GitTabId)}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {tabs.list.map((tab) => (
                <SelectItem key={tab} value={tab}>
                  {GIT_TAB_LABELS[tab]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
    </SettingsFrame>
  )
}

function CardsForm({ instance, onDone, onRename }: FormProps): React.JSX.Element {
  const { panels, web } = useTaskPageContext()
  const name = useNameField(instance, web.enabledWebPanels)
  const cards = usePick<SettingsCardId>(SETTINGS_CARDS, settingsCardsOf(instance))
  return (
    <SettingsFrame
      title="Settings cards"
      icon={<Settings2 className="size-4 text-muted-foreground" />}
      description="Which cards this panel shows."
      canSave={cards.list.length > 0}
      onDone={onDone}
      onSave={() => {
        name.save(onRename)
        const before = settingsCardsOf(instance)
        if (JSON.stringify(before ?? undefined) !== JSON.stringify(cards.stored))
          panels.updateInstanceSettings(instance.id, { settingsCards: cards.stored })
        return true
      }}
    >
      {name.field}
      <div className="grid gap-2">
        <Label>Cards</Label>
        <div role="group" aria-label="Cards" className="grid gap-2.5">
          {SETTINGS_CARDS.map((card) => (
            <CheckRow
              key={card}
              label={SETTINGS_CARD_LABELS[card]}
              icon={createElement(SETTINGS_CARD_ICONS[card], {
                className: 'size-4 text-muted-foreground'
              })}
              checked={cards.picked.has(card)}
              onChange={(on) => cards.toggle(card, on)}
            />
          ))}
        </div>
      </div>
    </SettingsFrame>
  )
}

function ArtifactForm({ instance, onDone, onRename }: FormProps): React.JSX.Element {
  const { panels, web, settings } = useTaskPageContext()
  const name = useNameField(instance, web.enabledWebPanels)
  const [artifactId, setArtifactId] = useState(artifactIdOf(instance) ?? '')
  return (
    <SettingsFrame
      title="Artifact settings"
      icon={<Paperclip className={`size-4 ${PANEL_KINDS.artifact.iconClassName ?? ''}`} />}
      canSave={artifactId !== ''}
      onDone={onDone}
      onSave={() => {
        name.save(onRename)
        if (artifactId !== artifactIdOf(instance))
          panels.updateInstanceSettings(instance.id, { artifactId })
        return true
      }}
    >
      {name.field}
      <Field label="Artifact" hint="The file this panel shows.">
        {(id) => (
          <Select value={artifactId} onValueChange={setArtifactId}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue placeholder="Pick a file" />
            </SelectTrigger>
            <SelectContent>
              {settings.artifacts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
    </SettingsFrame>
  )
}

import { Fragment } from 'react'
import { GitPullRequest, Link, Plus, type LucideIcon } from 'lucide-react'
import type { GitTabId, PanelInstance } from '@slayzone/task-contracts'
import {
  GIT_TAB_LABELS,
  gitTabsOf,
  isPrPanelInstance,
  isWebPageInstance,
  prPanelSettings,
  SETTINGS_CARD_LABELS,
  SETTINGS_CARDS,
  webPageSettings
} from '@slayzone/task-contracts'
import {
  cn,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@slayzone/ui'
import { PANEL_KINDS, SETTINGS_CARD_ICONS, type PanelKind } from '../../panels/registry'
import { isRenderableKind, panelEnableId, PR_PANEL_LABEL } from '../panelTabMeta'
import { useCloseTaskMenu } from './TaskMenu'

/**
 * A panel a new instance can be added of: the task menu's "Add panel ›" lists them
 * (docs/plans/panel-model.md step 9), with icon and shortcut. A tab's right-click
 * "New <kind> panel" adds one next to it.
 */
export interface NewPanelChoice {
  /** Unique per choice (a kind, or a web panel's id). */
  key: string
  kind: PanelKind
  label: string
  icon: LucideIcon
  /** Settings of the new instance (a web panel: which one; an artifact: which file). */
  settings?: Record<string, unknown>
  /**
   * A submenu too (Git ▸, Artifacts ▸, Settings ▸): `all`, the whole (a click on the
   * choice itself adds it), set apart from `picks`, a panel of one part each.
   */
  submenu?: { all: NewPanelChoice; picks: NewPanelChoice[] }
}

/** Menu sections, in display order, and the kinds each holds. */
const SECTIONS: readonly { label: string; kinds: readonly PanelKind[] }[] = [
  { label: 'Run', kinds: ['agent', 'terminal', 'processes'] },
  { label: 'Code', kinds: ['editor', 'git'] },
  { label: 'Content', kinds: ['browser', 'web', 'artifacts'] },
  // Settings last: its submenu opens without the pointer crossing another item.
  { label: 'Task', kinds: ['activity', 'settings'] }
]

/** Kinds the menu offers (besides web panels), in order. */
const KINDS: readonly PanelKind[] = [
  'agent',
  'terminal',
  'browser',
  'editor',
  'git',
  'artifacts',
  'processes',
  'activity'
]

/** A new Web page (asks for its URL when it first shows). */
const WEB_PAGE_CHOICE: NewPanelChoice = {
  key: 'web-page',
  kind: 'web',
  label: 'Web page',
  icon: Link,
  settings: webPageSettings()
}

/**
 * Tabs a new git panel can show on its own: a task's git panel has no Worktrees tab,
 * and Conflicts joins the panel that shows the diff.
 */
const GIT_PANEL_TABS: readonly GitTabId[] = ['general', 'changes', 'pr', 'stash']

/** Git ▸ every tab, or a panel of one tab (each git panel picks its own, `gitTabs`). */
function gitChoice(): NewPanelChoice {
  const def = PANEL_KINDS.git
  return {
    key: 'git',
    kind: 'git',
    label: def.label,
    icon: def.icon,
    submenu: {
      all: { key: 'git:all', kind: 'git', label: 'All tabs', icon: def.icon },
      picks: GIT_PANEL_TABS.map(
        (tab): NewPanelChoice => ({
          key: `git:${tab}`,
          kind: 'git',
          label: GIT_TAB_LABELS[tab],
          icon: def.icon,
          settings: { gitTabs: [tab] }
        })
      )
    }
  }
}

/**
 * The Pull request panel: a Git panel of just the PR tab, offered on its own (one per
 * task; adding it again shows it). Git ▸ Pull request adds the same panel.
 */
function prChoice(): NewPanelChoice {
  return {
    key: 'pr',
    kind: 'git',
    label: PR_PANEL_LABEL,
    icon: GitPullRequest,
    settings: prPanelSettings()
  }
}

/**
 * Artifacts ▸ every file (the Artifacts panel), or a panel of one file. With no
 * files yet, just the Artifacts panel.
 */
function artifactsChoice(files: readonly { id: string; title: string }[]): NewPanelChoice {
  const def = PANEL_KINDS.artifacts
  const choice: NewPanelChoice = {
    key: 'artifacts',
    kind: 'artifacts',
    label: def.label,
    icon: def.icon
  }
  if (files.length === 0) return choice
  return {
    ...choice,
    submenu: {
      all: { key: 'artifacts:all', kind: 'artifacts', label: 'All files', icon: def.icon },
      picks: files.map(
        (a): NewPanelChoice => ({
          key: `artifact:${a.id}`,
          kind: 'artifact',
          label: a.title,
          icon: PANEL_KINDS.artifact.icon,
          settings: { artifactId: a.id }
        })
      )
    }
  }
}

/**
 * Settings ▸ all of it, or a panel of one card (each Settings panel picks its own,
 * `settingsCards`; adding a pick the task has shows that panel).
 */
function settingsChoice(): NewPanelChoice {
  const def = PANEL_KINDS.settings
  return {
    key: 'settings',
    kind: 'settings',
    label: def.label,
    icon: def.icon,
    submenu: {
      all: { key: 'settings:all', kind: 'settings', label: 'All of Settings', icon: def.icon },
      picks: SETTINGS_CARDS.map(
        (card): NewPanelChoice => ({
          key: `settings:${card}`,
          kind: 'settings',
          label: SETTINGS_CARD_LABELS[card],
          icon: SETTINGS_CARD_ICONS[card],
          settings: { settingsCards: [card] }
        })
      )
    }
  }
}

/**
 * Every panel a new instance can be added of, in display order: the kinds, a Web
 * page, each configured web panel (a web page preset), Artifacts ▸ one per task
 * file, and Settings ▸ (all of it, or one card).
 */
export function newPanelChoices(
  webPanels: readonly { id: string; name: string }[],
  isEnabled: (legacyId: string) => boolean,
  artifacts: readonly { id: string; title: string }[] = []
): NewPanelChoice[] {
  const enabled = (kind: PanelKind): boolean => {
    const enableId = panelEnableId(kind)
    return !!enableId && isEnabled(enableId)
  }
  const out: NewPanelChoice[] = []
  for (const kind of KINDS) {
    const def = PANEL_KINDS[kind]
    if (!def.multiInstance || !enabled(kind)) continue
    if (kind === 'git') out.push(gitChoice(), prChoice())
    else
      out.push(
        kind === 'artifacts'
          ? artifactsChoice(enabled('artifact') ? artifacts : [])
          : { key: kind, kind, label: def.label, icon: def.icon }
      )
  }
  out.push(WEB_PAGE_CHOICE)
  for (const wp of webPanels)
    out.push({
      key: wp.id,
      kind: 'web',
      label: wp.name,
      icon: PANEL_KINDS.web.icon,
      settings: { panelId: wp.id }
    })
  if (enabled('settings')) out.push(settingsChoice())
  return out
}

/**
 * The kind whose shortcut a (non-web) choice shows: the kind's own choice only. A pick
 * of a kind (Pull request, a Git panel of one tab) is not what the kind's shortcut
 * toggles, so it shows none.
 */
export function choiceShortcutKind(choice: NewPanelChoice): PanelKind | null {
  return choice.key === choice.kind ? choice.kind : null
}

/**
 * Choices grouped into the menu's sections (empty sections dropped), each in its
 * section's kind order (stable within a kind): related kinds sit together, e.g.
 * the web pages together.
 */
export function newPanelSections(
  choices: readonly NewPanelChoice[]
): { label: string; choices: NewPanelChoice[] }[] {
  return SECTIONS.map((s) => ({
    label: s.label,
    choices: choices
      .filter((c) => s.kinds.includes(c.kind))
      .sort((a, b) => s.kinds.indexOf(a.kind) - s.kinds.indexOf(b.kind))
  })).filter((s) => s.choices.length > 0)
}

/** The choice that adds another panel like `instance` (null: its kind stays single). */
export function newPanelChoiceLike(
  instance: PanelInstance,
  webPanels: readonly { id: string; name: string }[]
): NewPanelChoice | null {
  if (!isRenderableKind(instance.kind) || !PANEL_KINDS[instance.kind].multiInstance) return null
  // A Settings panel is one per pick, Activity one per task: "another like it" would
  // only show it again.
  if (instance.kind === 'settings' || instance.kind === 'activity') return null
  const def = PANEL_KINDS[instance.kind]
  // An Artifact panel is about one file: another needs a file (⋮ → Add panel → Artifact).
  if (instance.kind === 'artifact') return null
  if (isWebPageInstance(instance)) return WEB_PAGE_CHOICE
  // The Pull request panel is one per task: "another like it" would only show it again.
  if (isPrPanelInstance(instance)) return null
  // Another git panel like this one shows the same tabs.
  const gitTabs = gitTabsOf(instance)
  if (gitTabs)
    return {
      key: `git:${gitTabs.join('+')}`,
      kind: 'git',
      label: gitTabs.map((t) => GIT_TAB_LABELS[t]).join(' + '),
      icon: def.icon,
      settings: { gitTabs }
    }
  if (instance.kind !== 'web')
    return { key: def.kind, kind: def.kind, label: def.label, icon: def.icon }
  const webId =
    typeof instance.settings.panelId === 'string' ? instance.settings.panelId : instance.id
  const wp = webPanels.find((p) => p.id === webId)
  return wp
    ? { key: wp.id, kind: 'web', label: wp.name, icon: def.icon, settings: { panelId: wp.id } }
    : null
}

/**
 * The task menu's "Add panel ›" entry: every panel a new instance can be added of,
 * in sections, each with its icon and shortcut. Nothing to add: nothing rendered.
 */
export function NewPanelSubmenu({
  choices,
  onAdd,
  shortcutOf
}: {
  choices: readonly NewPanelChoice[]
  onAdd: (choice: NewPanelChoice) => void
  /**
   * The shortcut shown beside a choice (the kind's or the web panel's). A pick of a
   * kind (Pull request) has none of its own: see `choiceShortcutKind`.
   */
  shortcutOf: (choice: NewPanelChoice) => string | null
}): React.JSX.Element | null {
  const closeMenu = useCloseTaskMenu()
  const sections = newPanelSections(choices)
  if (sections.length === 0) return null
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="task-menu-new-panel">
        <Plus className="size-4" />
        <span>Add panel</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          data-testid="new-panel-menu-content"
          className="w-max min-w-60 max-w-80 max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
        >
          {sections.map((section, i) => (
            <DropdownMenuGroup key={section.label} aria-label={section.label}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {section.label}
              </DropdownMenuLabel>
              {section.choices.map((c) => {
                if (c.submenu) {
                  const { all, picks } = c.submenu
                  return (
                    <DropdownMenuSub key={c.key}>
                      <DropdownMenuSubTrigger
                        data-testid={`new-panel-${c.key}`}
                        // A click on the choice itself adds its whole; hover (or →) opens
                        // the submenu for one part.
                        onClick={(e) => {
                          e.preventDefault()
                          onAdd(all)
                          closeMenu()
                        }}
                      >
                        <c.icon className={cn('size-4', PANEL_KINDS[c.kind].iconClassName)} />
                        <span className="truncate">{c.label}</span>
                      </DropdownMenuSubTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuSubContent className="w-max min-w-48 max-w-80 max-h-80 overflow-y-auto">
                          {[all, ...picks].map((child) => (
                            <Fragment key={child.key}>
                              <DropdownMenuItem
                                data-testid={`new-panel-${child.key}`}
                                onSelect={() => onAdd(child)}
                              >
                                <child.icon
                                  className={cn('size-4', PANEL_KINDS[child.kind].iconClassName)}
                                />
                                <span className="truncate">{child.label}</span>
                              </DropdownMenuItem>
                              {child === all && <DropdownMenuSeparator />}
                            </Fragment>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuPortal>
                    </DropdownMenuSub>
                  )
                }
                const shortcut = shortcutOf(c)
                return (
                  <DropdownMenuItem
                    key={c.key}
                    data-testid={`new-panel-${c.key}`}
                    onSelect={() => onAdd(c)}
                  >
                    <c.icon className={cn('size-4', PANEL_KINDS[c.kind].iconClassName)} />
                    <span className="truncate">{c.label}</span>
                    {shortcut && (
                      <span className="ml-4 text-[10px] text-muted-foreground tabular-nums">
                        {shortcut}
                      </span>
                    )}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  )
}

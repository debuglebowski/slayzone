import { Link, Plus, type LucideIcon } from 'lucide-react'
import type { GitTabId, PanelInstance } from '@slayzone/task-contracts'
import {
  GIT_TAB_LABELS,
  gitTabsOf,
  isWebPageInstance,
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
import { PANEL_KINDS, type PanelKind } from '../../panels/registry'
import { isRenderableKind, panelEnableId } from '../panelTabMeta'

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
  /** A submenu instead (Artifact ▸ the task's files); the choice itself adds nothing. */
  children?: NewPanelChoice[]
}

/** Menu sections, in display order, and the kinds each holds. */
const SECTIONS: readonly { label: string; kinds: readonly PanelKind[] }[] = [
  { label: 'Run', kinds: ['agent', 'terminal', 'processes'] },
  { label: 'Code', kinds: ['editor', 'git'] },
  { label: 'Content', kinds: ['browser', 'web', 'artifacts', 'artifact'] },
  { label: 'Task', kinds: ['description', 'subtasks', 'details'] }
]

/** Kinds the menu offers (besides web panels), in order. */
const KINDS: readonly PanelKind[] = [
  'agent',
  'terminal',
  'browser',
  'editor',
  'git',
  'artifacts',
  'processes'
]

/** Settings' cards on their own (one each per task: adding one the task has shows it). */
const TASK_KINDS: readonly PanelKind[] = ['description', 'subtasks', 'details']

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
    children: [
      { key: 'git:all', kind: 'git', label: 'All tabs', icon: def.icon },
      ...GIT_PANEL_TABS.map(
        (tab): NewPanelChoice => ({
          key: `git:${tab}`,
          kind: 'git',
          label: GIT_TAB_LABELS[tab],
          icon: def.icon,
          settings: { gitTabs: [tab] }
        })
      )
    ]
  }
}

/**
 * Every panel a new instance can be added of, in display order: the kinds, a Web
 * page, each configured web panel (a web page preset), Artifact ▸ one per task
 * file, and Settings' cards on their own.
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
    out.push(kind === 'git' ? gitChoice() : { key: kind, kind, label: def.label, icon: def.icon })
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
  if (enabled('artifact') && artifacts.length > 0) {
    const def = PANEL_KINDS.artifact
    out.push({
      key: 'artifact',
      kind: 'artifact',
      label: def.label,
      icon: def.icon,
      children: artifacts.map((a) => ({
        key: `artifact:${a.id}`,
        kind: 'artifact',
        label: a.title,
        icon: def.icon,
        settings: { artifactId: a.id }
      }))
    })
  }
  for (const kind of TASK_KINDS) {
    if (!enabled(kind)) continue
    const def = PANEL_KINDS[kind]
    out.push({ key: kind, kind, label: def.label, icon: def.icon })
  }
  return out
}

/**
 * Choices grouped into the menu's sections (empty sections dropped), each in its
 * section's kind order (stable within a kind): related kinds sit together, e.g.
 * Artifacts beside Artifact ▸.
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
  const def = PANEL_KINDS[instance.kind]
  // An Artifact panel is about one file: another needs a file (⋮ → Add panel → Artifact).
  if (instance.kind === 'artifact') return null
  if (isWebPageInstance(instance)) return WEB_PAGE_CHOICE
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
  /** The shortcut shown beside a choice (the kind's or the web panel's). */
  shortcutOf: (choice: NewPanelChoice) => string | null
}): React.JSX.Element | null {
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
                if (c.children)
                  return (
                    <DropdownMenuSub key={c.key}>
                      <DropdownMenuSubTrigger data-testid={`new-panel-${c.key}`}>
                        <c.icon className={cn('size-4', PANEL_KINDS[c.kind].iconClassName)} />
                        <span className="truncate">{c.label}</span>
                      </DropdownMenuSubTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuSubContent className="w-max min-w-48 max-w-80 max-h-80 overflow-y-auto">
                          {c.children.map((child) => (
                            <DropdownMenuItem
                              key={child.key}
                              data-testid={`new-panel-${child.key}`}
                              onSelect={() => onAdd(child)}
                            >
                              <child.icon
                                className={cn('size-4', PANEL_KINDS[child.kind].iconClassName)}
                              />
                              <span className="truncate">{child.label}</span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuPortal>
                    </DropdownMenuSub>
                  )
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

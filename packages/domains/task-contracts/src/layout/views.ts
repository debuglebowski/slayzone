/**
 * Panel layouts of views (docs/plans/spaces-and-views.md, phase 2). A view is a
 * workspace like a task's, over the panels that make sense outside one task: the
 * board across projects, everything agents reported, agents over time, a
 * web page, its own artifacts (all of them, or one). A view scoped to one project also
 * offers that project's own panels (its Editor, Git, Processes, Automations: what the
 * project's Home showed beside its board). Same layout model and ops as a task
 * (./types, ./ops).
 */
import type { LayoutColumn, PanelInstance, PanelKind, TaskLayout } from './types'

/** The kinds a view offers, in menu order. */
export const VIEW_PANEL_KINDS = [
  'prs',
  'triage',
  'tasks',
  'activity',
  'timeline',
  'orchestrator',
  'portal',
  'web',
  'artifacts',
  'artifact',
  'editor',
  'git',
  'processes',
  'automations'
] as const satisfies readonly PanelKind[]
export type ViewPanelKind = (typeof VIEW_PANEL_KINDS)[number]

/** The view kinds about one project: only a view scoped to a project offers them. */
export const PROJECT_VIEW_PANEL_KINDS = [
  'editor',
  'git',
  'processes',
  'automations'
] as const satisfies readonly ViewPanelKind[]
export type ProjectViewPanelKind = (typeof PROJECT_VIEW_PANEL_KINDS)[number]

export const isProjectViewPanelKind = (kind: string): kind is ProjectViewPanelKind =>
  (PROJECT_VIEW_PANEL_KINDS as readonly string[]).includes(kind)

export const isViewPanelKind = (kind: string): kind is ViewPanelKind =>
  (VIEW_PANEL_KINDS as readonly string[]).includes(kind)

/** `[instanceId, kind, name?]` per tab, tabs per slot, slots per column. */
type Spec = [string, ViewPanelKind, string?][][][]

/** `hidden`: slot ids (a slot's id is its first tab's) that start hidden, toggled on from the header. */
function layoutOf(spec: Spec, layoutId: string, hidden: readonly string[] = []): TaskLayout {
  const instances: Record<string, PanelInstance> = {}
  const columns: LayoutColumn[] = spec.map((slots) => ({
    id: slots[0][0][0],
    size: { unit: 'fr', value: 1 },
    slots: slots.map((tabs) => {
      for (const [id, kind, name] of tabs)
        instances[id] = { id, kind, settings: {}, ...(name ? { name } : {}) }
      return {
        id: tabs[0][0],
        weight: 1,
        activeInstanceId: tabs[0][0],
        tabs: tabs.map(([instanceId]) => ({ instanceId })),
        ...(hidden.includes(tabs[0][0]) ? { hidden: true } : {})
      }
    })
  }))
  return { v: 1, rev: 0, layoutId, columns, instances }
}

/** What a view with no layout yet starts with (`ViewDef.preset`). */
export function viewPresetLayout(preset: string): TaskLayout {
  switch (preset) {
    case 'tasks':
      // The board of the view's tasks, alone (Needs me: the tasks that need you).
      return layoutOf([[[['tasks:00000001', 'tasks']]]], 'view:tasks')
    case 'overview':
      return layoutOf(
        [[[['tasks:00000001', 'tasks']]], [[['activity:00000001', 'activity']]]],
        'view:overview'
      )
    case 'activity':
      return layoutOf([[[['activity:00000001', 'activity']]]], 'view:activity')
    case 'reviews':
      // The review inbox: my pull requests across GitHub, alone.
      return layoutOf([[[['prs:00000001', 'prs']]]], 'view:reviews')
    case 'triage':
      // Triage: new tasks across projects, alone.
      return layoutOf([[[['triage:00000001', 'triage']]]], 'view:triage')
    case 'project':
      // A project's own view, like a task: its board, and the project's Editor, Git,
      // Processes and Automations as panels of their own, toggled from the header
      // (hidden until then), like the project's Home showed them.
      return layoutOf(
        [
          [[['tasks:00000001', 'tasks', 'Kanban']]],
          [[['editor:00000001', 'editor']]],
          [[['git:00000001', 'git']]],
          [[['processes:00000001', 'processes']]],
          [[['automations:00000001', 'automations']]]
        ],
        'view:project',
        ['editor:00000001', 'git:00000001', 'processes:00000001', 'automations:00000001']
      )
    default:
      return layoutOf([], 'view:blank')
  }
}

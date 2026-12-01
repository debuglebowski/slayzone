/**
 * Panel layouts of views (docs/plans/spaces-and-views.md, phase 2). A view is a
 * workspace like a task's, over the panels that make sense outside one task: its
 * Inbox, the board across projects, everything agents reported, agents over time, a
 * web page, its own artifacts (all of them, or one). Same layout model and ops as a
 * task (./types, ./ops).
 */
import type { LayoutColumn, PanelInstance, PanelKind, TaskLayout } from './types'

/** The kinds a view offers, in menu order. */
export const VIEW_PANEL_KINDS = [
  'inbox',
  'tasks',
  'activity',
  'timeline',
  'orchestrator',
  'web',
  'artifacts',
  'artifact'
] as const satisfies readonly PanelKind[]
export type ViewPanelKind = (typeof VIEW_PANEL_KINDS)[number]

export const isViewPanelKind = (kind: string): kind is ViewPanelKind =>
  (VIEW_PANEL_KINDS as readonly string[]).includes(kind)

/** `[instanceId, kind]` per tab, tabs per slot, slots per column. */
type Spec = [string, ViewPanelKind][][][]

function layoutOf(spec: Spec, layoutId: string): TaskLayout {
  const instances: Record<string, PanelInstance> = {}
  const columns: LayoutColumn[] = spec.map((slots) => ({
    id: slots[0][0][0],
    size: { unit: 'fr', value: 1 },
    slots: slots.map((tabs) => {
      for (const [id, kind] of tabs) instances[id] = { id, kind, settings: {} }
      return {
        id: tabs[0][0],
        weight: 1,
        activeInstanceId: tabs[0][0],
        tabs: tabs.map(([instanceId]) => ({ instanceId }))
      }
    })
  }))
  return { v: 1, rev: 0, layoutId, columns, instances }
}

/** What a view with no layout yet starts with (`ViewDef.preset`). */
export function viewPresetLayout(preset: string): TaskLayout {
  switch (preset) {
    case 'inbox':
      return layoutOf([[[['inbox:00000001', 'inbox']]]], 'view:inbox')
    case 'overview':
      return layoutOf(
        [
          [[['tasks:00000001', 'tasks']]],
          [[['inbox:00000001', 'inbox']], [['activity:00000001', 'activity']]]
        ],
        'view:overview'
      )
    case 'activity':
      return layoutOf([[[['activity:00000001', 'activity']]]], 'view:activity')
    default:
      return layoutOf([], 'view:blank')
  }
}

/**
 * Slay Mode in a space: the same as its sidebar (the tasks its blocks list, in their order,
 * `space-tasks.ts`), or by rules of its own, so the sidebar may list every open task while
 * Slay Mode takes only what is In progress. Own rules pick from every task, not from what
 * the blocks list. Triage and Refine follow the blocks either way.
 *
 * Pure.
 */
import type { SlayModeConditions, SlayModeSettings } from './slay-mode'
import type { Space, SpaceBlock, SpaceSlayMode } from './spaces'
import { isConditionGroup } from './task-conditions'

type Rules = Pick<SlayModeSettings, 'conditions' | 'sorts'>

/** The space's own Slay Mode rules; null: same as its sidebar (or no space). */
export function ownSlayModeRules(space: Pick<Space, 'slayMode'> | null | undefined): Rules | null {
  const own = space?.slayMode
  return own?.custom ? { conditions: own.conditions, sorts: own.sorts } : null
}

/**
 * The space's rules as it is customized: the ones it had, else Slay Mode's settings, kept
 * to the projects its blocks pick (so customizing a one-project space stays in it).
 */
export function customizeSlayMode(
  space: Pick<Space, 'blocks' | 'slayMode'>,
  { conditions, sorts }: Rules
): SpaceSlayMode {
  if (space.slayMode) return { ...space.slayMode, custom: true }
  const projectIds = pickedProjectIds(space.blocks)
  return {
    custom: true,
    conditions: projectIds ? withinProjects(conditions, projectIds) : conditions,
    sorts
  }
}

/** Back to the sidebar's tasks, the rules kept for the next time. */
export const followSidebar = (own: SpaceSlayMode): SpaceSlayMode => ({ ...own, custom: false })

function withinProjects(conditions: SlayModeConditions, projectIds: string[]): SlayModeConditions {
  const within = { field: 'project' as const, op: 'is' as const, values: projectIds }
  const together = conditions.op === 'and' || conditions.items.length < 2
  return { op: 'and', items: [within, ...(together ? conditions.items : [conditions])] }
}

/** The projects the blocks that list tasks are kept to; null: some block shows any project. */
function pickedProjectIds(blocks: readonly SpaceBlock[]): string[] | null {
  const out = new Set<string>()
  for (const block of blocks) {
    const ids = blockProjectIds(block)
    if (ids === 'any') return null
    for (const id of ids) out.add(id)
  }
  return out.size > 0 ? [...out] : null
}

function blockProjectIds(block: SpaceBlock): readonly string[] | 'any' {
  if (block.type === 'projects')
    return Array.isArray(block.config.projects) ? block.config.projects : 'any'
  if (block.type !== 'tasks') return []
  const { op, items } = block.config.conditions
  // Only a condition every listed task meets keeps the block to its projects.
  if (op === 'or' && items.length > 1) return 'any'
  const picked = items.find(
    (it) => !isConditionGroup(it) && it.field === 'project' && it.op === 'is'
  )
  return picked && !isConditionGroup(picked) ? picked.values : 'any'
}

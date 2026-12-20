import type { SlayzoneDb } from '@slayzone/platform'
import { SettingsService } from '@slayzone/settings-core/server'
import { parseColumnsConfig } from '@slayzone/projects-contracts'
import {
  columnKindOf,
  NEEDS_YOU_RULES_SETTING,
  needsYouScope,
  parseNeedsYouRules,
  rulesUse,
  type NeedsYouRules,
  type NeedsYouScope
} from '@slayzone/task-contracts'

/**
 * What the Needs you rules say of tasks on this hub (`needsYouScope`,
 * task-contracts needs-you-rules.ts), for what the hub decides itself: the unread mark of
 * a task entering Needs you (`attention.ts`), the phone's notices (hub
 * `needs-you-watch.ts`), Slack's.
 *
 * Whose rules: the person the task's agent is for — its main tab's owner, else its
 * project's owner, as the phone push picks its recipient (push `attention-push.ts`). A
 * hub without login has one person: its own settings. The facts come from this hub's
 * rows: the column's kind (its project's columns), project, priority, sub-task, tags and
 * whether a task here orchestrates it (`task_controls`) — tags and controls read only
 * when some rules use them.
 */
export async function needsYouScopesOf(
  db: SlayzoneDb,
  taskIds: readonly string[]
): Promise<Map<string, NeedsYouScope>> {
  const scopes = new Map<string, NeedsYouScope>()
  const ids = [...new Set(taskIds)]
  if (ids.length === 0) return scopes
  const rows: ScopeRow[] = []
  for (const chunk of chunks(ids)) rows.push(...(await readRows(db, chunk)))

  const rulesByOwner = new Map<string | null, NeedsYouRules>()
  for (const r of rows)
    if (!rulesByOwner.has(r.owner)) rulesByOwner.set(r.owner, await readRules(db, r.owner))
  const all = [...rulesByOwner.values()]
  const tags = all.some((rules) => rulesUse(rules, 'tags'))
    ? await readTags(db, ids)
    : new Map<string, string[]>()
  const orchestrated = all.some((rules) => rulesUse(rules, 'orchestrated'))
    ? await readOrchestrated(db, ids)
    : new Set<string>()

  for (const r of rows) {
    const rules = rulesByOwner.get(r.owner)
    if (!rules) continue
    scopes.set(
      r.id,
      needsYouScope(rules, {
        column: columnKindOf(r.status, parseColumnsConfig(r.columns_config)),
        projectId: r.project_id,
        priority: r.priority,
        tagIds: tags.get(r.id) ?? [],
        orchestrated: orchestrated.has(r.id),
        subtask: r.parent_id != null
      })
    )
  }
  return scopes
}

/** {@link needsYouScopesOf} for one task; undefined: no such task. */
export async function needsYouScopeOf(
  db: SlayzoneDb,
  taskId: string
): Promise<NeedsYouScope | undefined> {
  return (await needsYouScopesOf(db, [taskId])).get(taskId)
}

interface ScopeRow {
  id: string
  project_id: string
  status: string
  priority: number
  parent_id: string | null
  columns_config: string | null
  owner: string | null
}

const CHUNK = 500
function* chunks<T>(list: readonly T[]): Generator<T[]> {
  for (let i = 0; i < list.length; i += CHUNK) yield list.slice(i, i + CHUNK)
}
const marks = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

function readRows(db: SlayzoneDb, ids: readonly string[]): Promise<ScopeRow[]> {
  return db.all<ScopeRow>(
    `SELECT t.id, t.project_id, t.status, t.priority, t.parent_id, p.columns_config,
            COALESCE(tab.owner_user_id, p.owner_user_id) AS owner
       FROM tasks t
       LEFT JOIN projects p ON p.id = t.project_id
       LEFT JOIN terminal_tabs tab
         ON tab.task_id = t.id AND tab.id = COALESCE(t.main_agent_tab_id, t.id)
      WHERE t.id IN (${marks(ids.length)})`,
    [...ids]
  )
}

async function readRules(db: SlayzoneDb, userId: string | null): Promise<NeedsYouRules> {
  const raw = await SettingsService.forDatabase(db).forUser(userId).get(NEEDS_YOU_RULES_SETTING)
  return parseNeedsYouRules(raw ?? null)
}

async function readTags(db: SlayzoneDb, ids: readonly string[]): Promise<Map<string, string[]>> {
  const byTask = new Map<string, string[]>()
  for (const chunk of chunks(ids)) {
    const rows = await db.all<{ task_id: string; tag_id: string }>(
      `SELECT task_id, tag_id FROM task_tags WHERE task_id IN (${marks(chunk.length)})`,
      [...chunk]
    )
    for (const r of rows) byTask.set(r.task_id, [...(byTask.get(r.task_id) ?? []), r.tag_id])
  }
  return byTask
}

async function readOrchestrated(db: SlayzoneDb, ids: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const chunk of chunks(ids)) {
    const rows = await db.all<{ task_id: string }>(
      `SELECT c.task_id FROM task_controls c
         JOIN tasks o ON o.id = c.controller_id AND o.deleted_at IS NULL
        WHERE c.task_id IN (${marks(chunk.length)})`,
      [...chunk]
    )
    for (const r of rows) out.add(r.task_id)
  }
  return out
}

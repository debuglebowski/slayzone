import type { SlayzoneDb } from '@slayzone/platform'
import {
  type BranchSwitchFindingPayload,
  FINDINGS_OFF_SETTING,
  findingInput,
  findingKey,
  type FindingKind,
  parseFindingKindsOff,
  FINDING_STATES,
  type FindingInput,
  type FindingState,
  type TaskFinding
} from '@slayzone/task-contracts'

/**
 * Store and read task findings (`task_findings`, migration v245; the model is in
 * `@slayzone/task-contracts` findings.ts). Writers: the computers (findings derived
 * from an agent's hooks, relayed by the hub), the app (a PR it sees for the task's
 * branch, and the user's ✕ / Let agent decide).
 *
 * Linking goes through the task's own fields, never through here: a PR is linked by the
 * task update that sets `pr_url` (the card's button, `slay tasks update --pr`, the git
 * panel), an issue by the one that sets `issue_url` (`--issue`). A finding the task already holds is resolved when read, so every way of
 * linking it clears it from the card.
 */

interface FindingRow {
  id: string
  task_id: string
  kind: string
  key: string
  payload: string
  source: string
  state: string
  created_at: string
  updated_at: string
}

const COLS = 'id, task_id, kind, key, payload, source, state, created_at, updated_at'
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"

function toFinding(r: FindingRow): TaskFinding | null {
  let payload: unknown
  try {
    payload = JSON.parse(r.payload)
  } catch {
    return null
  }
  // Read back through the input schema: a row a newer build wrote (an unknown kind)
  // is skipped, never shown half-understood.
  const parsed = findingInput.safeParse({ kind: r.kind, source: r.source, payload })
  if (!parsed.success) return null
  const state = (FINDING_STATES as readonly string[]).includes(r.state)
    ? (r.state as FindingState)
    : 'open'
  return {
    ...parsed.data,
    id: r.id,
    taskId: r.task_id,
    key: r.key,
    state,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  } as TaskFinding
}

interface TaskLinks {
  pr_url: string | null
  issue_url: string | null
  has_worktree: number | null
}
const TASK_LINKS = 'SELECT pr_url, issue_url, has_worktree FROM tasks WHERE id = ?'

/** The kinds turned off on this hub (Settings → Tasks → Detected work). */
async function kindsOff(db: SlayzoneDb): Promise<FindingKind[]> {
  const row = await db.get<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', [
    FINDINGS_OFF_SETTING
  ])
  return parseFindingKindsOff(row?.value)
}

const same = (linked: string | null, url: string): boolean => !!linked && linked.trim() === url

/**
 * Whether the task already holds what the finding offers: its PR or issue is the linked
 * one, or (a worktree) it has a worktree now — a task links one, so the others are moot.
 */
function heldByTask(f: FindingInput, task: TaskLinks): boolean {
  if (f.kind === 'pr') return same(task.pr_url, f.payload.url)
  if (f.kind === 'worktree') return !!task.has_worktree
  if (f.kind === 'url' && f.payload.category === 'issue') return same(task.issue_url, f.payload.url)
  if (f.kind === 'url' && f.payload.category === 'pr') return same(task.pr_url, f.payload.url)
  return false
}

/**
 * Store findings for a task: new ones open, known ones keep their state (a dismissed
 * finding found again stays dismissed) and take the newer payload. Returns how many
 * were new. A finding the task already holds is stored resolved; a kind turned off is
 * not stored.
 */
export async function recordFindings(
  db: SlayzoneDb,
  taskId: string,
  inputs: readonly unknown[]
): Promise<number> {
  const task = await db.get<TaskLinks>(TASK_LINKS, [taskId])
  if (!task) return 0
  const off = await kindsOff(db)
  let added = 0
  for (const raw of inputs.slice(0, 100)) {
    const parsed = findingInput.safeParse(raw)
    if (!parsed.success || off.includes(parsed.data.kind)) continue
    let input: FindingInput = parsed.data
    // A task with a worktree links no other one.
    if (input.kind === 'worktree' && task.has_worktree) continue
    if (input.kind === 'branch_switch') {
      // Only a SHARED folder switching branch is a finding: a task's own worktree is its
      // to switch.
      if (task.has_worktree) continue
      const chained = await chainBranchSwitch(db, taskId, input.payload)
      if (chained === 'back') continue
      input = { ...input, payload: chained }
    }
    const key = findingKey(input)
    // A PR link the agent printed is the PR it opened, when that is a finding already.
    if (
      input.kind === 'url' &&
      input.payload.category === 'pr' &&
      (await db.get('SELECT 1 FROM task_findings WHERE task_id = ? AND kind = ? AND key = ?', [
        taskId,
        'pr',
        key
      ]))
    )
      continue
    const held = heldByTask(input, task)
    const existing = await db.get<{ id: string }>(
      'SELECT id FROM task_findings WHERE task_id = ? AND kind = ? AND key = ?',
      [taskId, input.kind, key]
    )
    if (existing) {
      await db.run(`UPDATE task_findings SET payload = ?, updated_at = ${NOW} WHERE id = ?`, [
        JSON.stringify(input.payload),
        existing.id
      ])
      continue
    }
    await db.run(
      'INSERT INTO task_findings (id, task_id, kind, key, payload, source, state) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        crypto.randomUUID(),
        taskId,
        input.kind,
        key,
        JSON.stringify(input.payload),
        input.source,
        held ? 'resolved' : 'open'
      ]
    )
    if (!held) added++
  }
  return added
}

/**
 * A branch switch read against the task's pending ones. Back to the branch a pending
 * switch came from: the folder is where it was, so those resolve and nothing is new
 * (`'back'`). On from a pending switch's branch (main → x → y): that one resolves and
 * the new one keeps where it all began (`from: main`).
 */
async function chainBranchSwitch(
  db: SlayzoneDb,
  taskId: string,
  payload: BranchSwitchFindingPayload
): Promise<BranchSwitchFindingPayload | 'back'> {
  const rows = await db.all<FindingRow>(
    `SELECT ${COLS} FROM task_findings WHERE task_id = ? AND kind = 'branch_switch' AND state IN ('open', 'delegated')`,
    [taskId]
  )
  const pending = rows
    .map(toFinding)
    .filter(
      (f): f is Extract<TaskFinding, { kind: 'branch_switch' }> => f?.kind === 'branch_switch'
    )
  const resolve = (ids: string[]) =>
    ids.length
      ? db.run(
          `UPDATE task_findings SET state = 'resolved', updated_at = ${NOW} WHERE id IN (${ids.map(() => '?').join(',')})`,
          ids
        )
      : Promise.resolve()
  const back = pending.filter((f) => f.payload.from === payload.branch)
  if (back.length) {
    await resolve(back.map((f) => f.id))
    return 'back'
  }
  const on = pending.filter(
    (f) => f.payload.branch === payload.from && f.payload.branch !== payload.branch
  )
  if (!on.length) return payload
  await resolve(on.map((f) => f.id))
  return { ...payload, from: on[0].payload.from ?? payload.from }
}

/**
 * A task's findings, oldest first, but for kinds turned off. Ones the task now holds are resolved on the way (and
 * stored so). `pendingOnly`: just what the card shows (open or delegated).
 */
export async function listFindings(
  db: SlayzoneDb,
  taskId: string,
  opts: { pendingOnly?: boolean } = {}
): Promise<TaskFinding[]> {
  const task = await db.get<TaskLinks>(TASK_LINKS, [taskId])
  if (!task) return []
  const off = await kindsOff(db)
  const rows = await db.all<FindingRow>(
    `SELECT ${COLS} FROM task_findings WHERE task_id = ? ORDER BY created_at, id`,
    [taskId]
  )
  const out: TaskFinding[] = []
  for (const row of rows) {
    const f = toFinding(row)
    if (!f || off.includes(f.kind)) continue
    if ((f.state === 'open' || f.state === 'delegated') && heldByTask(f, task)) {
      await db.run(
        `UPDATE task_findings SET state = 'resolved', updated_at = ${NOW} WHERE id = ?`,
        [f.id]
      )
      f.state = 'resolved'
    }
    if (opts.pendingOnly && f.state !== 'open' && f.state !== 'delegated') continue
    out.push(f)
  }
  return out
}

export class FindingError extends Error {
  constructor(
    /** 412: needs a connected computer. */
    readonly status: 400 | 404 | 412,
    message: string
  ) {
    super(message)
    this.name = 'FindingError'
  }
}

/** Set findings' state (✕ dismisses; Let agent decide delegates; an action resolves). */
export async function setFindingsState(
  db: SlayzoneDb,
  taskId: string,
  ids: readonly string[],
  state: FindingState
): Promise<TaskFinding[]> {
  if (!(FINDING_STATES as readonly string[]).includes(state))
    throw new FindingError(400, `Unknown state: ${state}`)
  const changed: TaskFinding[] = []
  for (const id of ids) {
    const row = await db.get<FindingRow>(
      `SELECT ${COLS} FROM task_findings WHERE id = ? AND task_id = ?`,
      [id, taskId]
    )
    if (!row) throw new FindingError(404, `No finding ${id} on this task`)
    await db.run(`UPDATE task_findings SET state = ?, updated_at = ${NOW} WHERE id = ?`, [
      state,
      id
    ])
    const f = toFinding({ ...row, state })
    if (f) changed.push(f)
  }
  return changed
}

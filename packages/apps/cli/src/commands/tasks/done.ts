import { apiPost } from '../../api'
import { resolveId } from './_shared'

export interface DoneOpts {
  close?: boolean
  force?: boolean
  removeWorktree?: boolean
  keepWorktree?: boolean
  discardChanges?: boolean
  closePr?: boolean
  mergePr?: boolean
  mergeStrategy?: string
  keepPr?: boolean
}

interface LinkedOutcome {
  worktree: 'removed' | 'kept' | 'none' | 'failed'
  pr: 'closed' | 'merged' | 'kept' | 'none'
  notes: string[]
  prNumber?: number
}

const STRATEGIES = new Set(['squash', 'merge', 'rebase'])

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

/** The flags as the hub's `linked` input; unset = the user's saved default. */
function linkedOf(opts: DoneOpts): Record<string, unknown> {
  if (opts.removeWorktree && opts.keepWorktree)
    fail('Pass one of --remove-worktree and --keep-worktree.')
  if ([opts.closePr, opts.mergePr, opts.keepPr].filter(Boolean).length > 1)
    fail('Pass one of --close-pr, --merge-pr and --keep-pr.')
  if (opts.mergeStrategy !== undefined && !STRATEGIES.has(opts.mergeStrategy))
    fail('--merge-strategy must be squash, merge or rebase.')
  if (opts.mergeStrategy !== undefined && !opts.mergePr)
    fail('--merge-strategy goes with --merge-pr.')
  if (opts.discardChanges && !opts.removeWorktree)
    fail('--discard-changes goes with --remove-worktree.')
  return {
    worktree: opts.removeWorktree ? 'remove' : opts.keepWorktree ? 'keep' : 'default',
    pr: opts.closePr ? 'close' : opts.mergePr ? 'merge' : opts.keepPr ? 'keep' : 'default',
    ...(opts.mergeStrategy ? { mergeStrategy: opts.mergeStrategy } : {}),
    ...(opts.discardChanges ? { discardChanges: true } : {})
  }
}

export async function doneAction(idPrefix: string | undefined, opts: DoneOpts): Promise<void> {
  const linked = linkedOf(opts)
  idPrefix = await resolveId(idPrefix)

  // POST /api/tasks/:id/done expresses the INTENT ("mark this done") and lets the
  // hub decide which column that means for the task's project — the completed
  // category, via `getDoneStatus`. That decision used to happen here, which meant
  // reading `projects.columns_config` out of the hub's SQLite file: `openDb()`
  // exits 1 when the file is absent, so `slay tasks done` could never work against
  // a hub on another machine.
  //
  // Not `PATCH /api/tasks/:id { status: 'done' }`: PATCH resolves `status` as an
  // ALIAS against the project's columns (id / label / slug), so a project whose
  // completed column is `closed` would 400 — while the done intent still has an
  // unambiguous answer there. Sending a concrete status would just move the
  // category lookup back into the CLI.
  //
  // The tab closes, as every "mark done" closes it (`completeTasksOp`); `--no-close`
  // keeps it open. The hub closes it over its menu bus and reports whether anything
  // could — a hub with no UI (standalone) answers `closed: false`.
  //
  // `linked`: the task's worktree and PR (--remove-worktree, --close-pr, --merge-pr…;
  // unset: the user's saved default, never one that loses work). The hub closes or
  // merges the PR first, then marks the task done (its agents stop — this command's
  // own agent included, so this process may not live to print the result), then
  // removes the worktree once they exited.
  const { data: task } = await apiPost<{
    ok: true
    data: {
      id: string
      title: string
      status: string
      closed: boolean
      linked?: LinkedOutcome
    }
  }>(`/api/tasks/${encodeURIComponent(idPrefix)}/done`, {
    close: opts.close !== false,
    // Completion stops every agent of the task; the hub refuses (409) while one
    // is mid-reply — this command's own agent included — unless --force.
    ...(opts.force ? { force: true } : {}),
    linked
  })

  console.log(`Done: ${task.id.slice(0, 8)}  ${task.title}`)
  const l = task.linked
  if (l) {
    if (l.pr === 'merged') console.log(`Merged PR #${l.prNumber}`)
    if (l.pr === 'closed') console.log(`Closed PR #${l.prNumber}`)
    if (l.worktree === 'removed') console.log('Removed worktree')
    for (const note of l.notes) console.log(note.charAt(0).toUpperCase() + note.slice(1))
  }

  // Only when asked for by name: a hub with no window has no tab to keep open either.
  if (opts.close === true && !task.closed) {
    console.error('Warning: cannot close tab — no app window attached to this hub')
  }
}

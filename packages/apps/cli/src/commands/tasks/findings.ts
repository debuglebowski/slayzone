import { Command } from 'commander'
import type { TaskFinding } from '@slayzone/task-contracts'
import { apiGet, apiPost } from '../../api'
import { resolveId } from './_shared'
import { updateAction } from './update'

/**
 * `slay tasks findings …`: what the task's agents did outside SlayZone (a PR they opened,
 * a branch switch in a shared folder, a worktree, a link), as the task's yellow badge and
 * card show it. A finding id may be a unique prefix. The task defaults to
 * $SLAYZONE_TASK_ID (`--task` for another).
 *
 *   list [--all] [--json]          pending findings (--all: dismissed and handled too)
 *   link <id> [--file <path>…]     link it to the task, as the card's main action does
 *   dismiss <id…>                  never suggested again
 */

const taskPath = async (task: string | undefined) =>
  `/api/tasks/${encodeURIComponent(await resolveId(task))}/findings`

function describe(f: TaskFinding): string {
  switch (f.kind) {
    case 'pr':
      return `PR #${f.payload.number} ${f.payload.url}${f.payload.title ? `  "${f.payload.title}"` : ''}`
    case 'branch_switch':
      return `branch switch to ${f.payload.branch}${f.payload.from ? ` (from ${f.payload.from})` : ''}${f.payload.folder ? ` in ${f.payload.folder}` : ''}`
    case 'worktree':
      return `worktree ${f.payload.path}${f.payload.branch ? ` (branch ${f.payload.branch})` : ''}`
    case 'url':
      return `${f.payload.category === 'other' ? 'link' : f.payload.category} ${f.payload.url}`
  }
}

async function findingOf(task: string | undefined, ref: string): Promise<TaskFinding> {
  const { data } = await apiGet<{ ok: true; data: TaskFinding[] }>(`${await taskPath(task)}?all=1`)
  const matches = data.filter((f) => f.id === ref || f.id.startsWith(ref))
  const exact = matches.find((f) => f.id === ref)
  if (exact || matches.length === 1) return exact ?? matches[0]
  console.error(
    matches.length ? `Finding id ${ref} is ambiguous` : `No finding ${ref} on this task`
  )
  process.exit(1)
}

/** Link a finding: the task update that holds it, or the branch switch's move. */
async function linkAction(ref: string, opts: { task?: string; file?: string[] }): Promise<void> {
  const f = await findingOf(opts.task, ref)
  const taskId = await resolveId(opts.task)
  switch (f.kind) {
    case 'pr':
      return updateAction(taskId, { pr: f.payload.url })
    case 'worktree':
      return updateAction(taskId, { worktreePath: f.payload.path })
    case 'url':
      if (f.payload.category === 'pr') return updateAction(taskId, { pr: f.payload.url })
      if (f.payload.category === 'issue') return updateAction(taskId, { issue: f.payload.url })
      await apiPost(`${await taskPath(opts.task)}/resolve`, { ids: [f.id] })
      console.log(`Nothing to link for ${f.payload.url}: marked handled`)
      return
    case 'branch_switch': {
      const { data } = await apiPost<{
        ok: true
        data: { worktreePath: string; carryUndone: boolean }
      }>(`${await taskPath(opts.task)}/${encodeURIComponent(f.id)}/move`, {
        files: opts.file ?? []
      })
      console.log(`Moved ${f.payload.branch} to the task worktree ${data.worktreePath}`)
      if (opts.file?.length && !data.carryUndone)
        console.log('The carried files are in a "SlayZone: carry…" commit on the branch')
      return
    }
  }
}

export function findingsSubcommand(): Command {
  const cmd = new Command('findings')
    .description('Work the agent did outside SlayZone (PRs, branch switches, worktrees, links)')
    .showHelpAfterError(true)

  cmd
    .command('list')
    .description('List the pending findings')
    .option('--task <id>', 'Task id (defaults to $SLAYZONE_TASK_ID)')
    .option('--all', 'Include dismissed and handled findings')
    .option('--json', 'Output as JSON')
    .action(async (opts: { task?: string; all?: boolean; json?: boolean }) => {
      const { data } = await apiGet<{ ok: true; data: TaskFinding[] }>(
        `${await taskPath(opts.task)}${opts.all ? '?all=1' : ''}`
      )
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2))
        return
      }
      if (data.length === 0) {
        console.log('No findings.')
        return
      }
      for (const f of data)
        console.log(
          `${f.id.slice(0, 8)}  ${describe(f)}${f.state === 'open' ? '' : `  [${f.state}]`}`
        )
    })

  cmd
    .command('link <id>')
    .description(
      'Link a finding to the task: a PR or issue to its links, a worktree as its worktree, a branch switch moved to a task worktree'
    )
    .option('--task <id>', 'Task id (defaults to $SLAYZONE_TASK_ID)')
    .option(
      '--file <path>',
      'A branch switch: an uncommitted file that goes along (repeat; the rest stay)',
      (v: string, prev: string[] = []) => [...prev, v]
    )
    .action((id: string, opts: { task?: string; file?: string[] }) => linkAction(id, opts))

  cmd
    .command('dismiss <ids...>')
    .description('Dismiss findings: never suggested again')
    .option('--task <id>', 'Task id (defaults to $SLAYZONE_TASK_ID)')
    .action(async (ids: string[], opts: { task?: string }) => {
      const { data } = await apiPost<{ ok: true; data: { ids: string[] } }>(
        `${await taskPath(opts.task)}/dismiss`,
        { ids }
      )
      console.log(`Dismissed ${data.ids.length}`)
    })

  return cmd
}

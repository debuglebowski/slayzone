import { registerTaskTransfers } from './transfers'
import { Command } from 'commander'
import { browserCommand } from './browser'
import { listAction } from './tasks/list'
import { createAction } from './tasks/create'
import { viewAction } from './tasks/view'
import { doneAction } from './tasks/done'
import { resetConversationAction } from './tasks/reset-conversation'
import { updateAction } from './tasks/update'
import { progressAction } from './tasks/progress'
import { worktreeAction } from './tasks/worktree'
import { archiveAction } from './tasks/archive'
import { deleteAction } from './tasks/delete'
import { openAction } from './tasks/open'
import { subtasksAction } from './tasks/subtasks'
import { subtaskAddAction } from './tasks/subtask-add'
import { searchAction } from './tasks/search'
import { tagAction } from './tasks/tag'
import { blockersAction } from './tasks/blockers'
import { blockingAction } from './tasks/blocking'
import { blockedAction } from './tasks/blocked'
import { artifactsSubcommand } from './tasks/artifacts'
import { triageSubcommand } from './tasks/triage'
import { snoozeAction, unsnoozeAction } from './tasks/snooze'
import { findingsSubcommand } from './tasks/findings'

export function tasksCommand(): Command {
  const cmd = new Command('tasks')
    .description('Manage tasks')
    .showSuggestionAfterError(true)
    .showHelpAfterError(true)

  // slay tasks list
  cmd
    .command('list')
    .description('List tasks')
    .option('--project <name|id>', 'Filter by project name (partial, case-insensitive) or ID')
    .option('--status <status>', 'Filter by status key')
    .option('--done', 'Show tasks in a completed category for each project')
    .option('--limit <n>', 'Max number of results', '100')
    .option('--json', 'Output as JSON')
    .action(listAction)

  // slay tasks create
  cmd
    .command('create <title>')
    .description('Create a new task')
    .option(
      '--project <name|id>',
      'Project name (partial, case-insensitive) or ID (defaults to $SLAYZONE_PROJECT_ID)'
    )
    .option(
      '--description <text>',
      'Task description (reference task specific artifacts via `[title](artifact:<artifact-id>)`)'
    )
    .option('--status <status>', 'Initial status key')
    .option(
      '--triage',
      "Land in the project's triage (Inbox) column for someone to accept or decline"
    )
    .option('--priority <n>', 'Priority 1-5 (1=highest)')
    .option(
      '--estimate <value>',
      "Estimate on the project's scale: a number, or XS-XL on a t-shirt scale"
    )
    .option(
      '--agent-estimate <value>',
      "Like --estimate, as the task's agent sizing it (for SuperSlay's Smart order)"
    )
    .option('--due <date>', 'Due date (YYYY-MM-DD or ISO 8601)')
    .option('--assignee <who>', 'Assign to a hub user in the project: me, an email, or a user id')
    .option('--template <name|id>', 'Task template for defaults')
    .option('--external-id <id>', 'External ID for deduplication (skips if already exists)')
    .option('--external-provider <provider>', 'External provider namespace', 'cli')
    .action(createAction)

  // slay tasks view
  cmd
    .command('view [id]')
    .description('Show task details (id prefix supported; defaults to $SLAYZONE_TASK_ID)')
    .option('--json', 'Output as JSON (with worktree_path and base_dir)')
    .action(viewAction)

  // slay tasks done
  cmd
    .command('done [id]')
    .description('Mark a task as done (id prefix supported; defaults to $SLAYZONE_TASK_ID)')
    .option('--close', 'Also close the task tab in the app')
    .option(
      '--force',
      'Complete even while an agent of the task is mid-reply (completion stops every agent)'
    )
    .action(doneAction)

  // slay tasks snooze / unsnooze
  cmd
    .command('snooze [id]')
    .description(
      'Snooze a task until a time, until other tasks reach a state, or both (wakes at ' +
        'whichever comes first). Id prefix supported; defaults to $SLAYZONE_TASK_ID'
    )
    .option('--until <when>', 'YYYY-MM-DD (08:00), an ISO time, or +Nd / +Nh')
    .option(
      '--wait <task=state>',
      'Wait for another task (id prefix) to reach a state: stopped, needs-you or running ' +
        '(its agent), a column of its project (Done, Review…), or a category (completed, ' +
        'canceled…); prefix agent:/status:/category: to be explicit. Repeatable',
      (value: string, prev: string[] = []) => [...prev, value]
    )
    .option('--any', 'With several --wait: wake when any one gets there (default: all)')
    .action(snoozeAction)

  cmd
    .command('unsnooze [id]')
    .description(
      'Unsnooze a task: it wakes now (id prefix supported; defaults to $SLAYZONE_TASK_ID)'
    )
    .action(unsnoozeAction)

  // slay tasks reset-conversation
  cmd
    .command('reset-conversation [id]')
    .description(
      "Reset a task's agent session — the next agent spawn in that tab starts fresh. " +
        'Sessions are per terminal tab; default = the main tab. Append-only (never deletes).'
    )
    .option(
      '--mode <mode>',
      'Limit to one agent (e.g. claude-code, codex). Default: every agent with a session in scope.'
    )
    .option('--tab <tab>', 'One terminal tab of the task: id, unique id prefix, or label')
    .option('--all-tabs', 'Every terminal tab of the task')
    .action(resetConversationAction)

  // slay tasks update
  cmd
    .command('update [id]')
    .description('Update a task (id prefix supported; defaults to $SLAYZONE_TASK_ID)')
    .option('--project <name|id>', 'Move to a project on this hub')
    .option('--title <title>', 'New title')
    .option(
      '--description <text>',
      'New description (reference task specific artifacts via `[title](artifact:<artifact-id>)`)'
    )
    .option('--append-description <text>', 'Append to existing description')
    .option('--status <status>', 'New status key')
    .option('--priority <n>', 'New priority 1-5')
    .option(
      '--estimate <value>',
      "Set the estimate on the project's scale: a number, or XS-XL on a t-shirt scale"
    )
    .option('--no-estimate', 'Clear the estimate')
    .option(
      '--agent-estimate <value>',
      "Size the task as its agent (same values as --estimate); a person's estimate is kept"
    )
    .option(
      '--next-run <duration>',
      "How long you'll work alone once the user answers your current wait: 45, 90m, 1.5h (SuperSlay's Smart order); cleared when you run again"
    )
    .option('--no-next-run', 'Clear the next run')
    .option('--due <date>', 'Set due date (YYYY-MM-DD or ISO 8601)')
    .option('--no-due', 'Clear due date')
    .option('--assignee <who>', 'Assign to a hub user in the project: me, an email, or a user id')
    .option('--no-assignee', 'Unassign the hub user')
    .option('--parent <id>', 'Reparent task under <id> (prefix supported, must be in same project)')
    .option('--no-parent', 'Detach task (make top-level)')
    .option(
      '--controlled-by <id>',
      "Set the task's orchestrator: the task that controls it (prefix supported)"
    )
    .option('--no-controlled-by', 'No orchestrator: its questions go straight to you')
    .option('--permanent', 'Convert temporary task to a real task')
    .option(
      '--agent <mode>',
      "Switch the task's agent (claude-code, codex, claude-chat, …): stops the running one; next start is a new conversation"
    )
    .option(
      '--worktree-path <path>',
      'Link a git worktree to this task (auto-derives parent branch + repo from project layout)'
    )
    .option(
      '--no-worktree-path',
      "Unlink the task's worktree (e.g. its folder was deleted); its agent then runs in the project folder. Deletes nothing"
    )
    .option('--pr <url>', "Link the task's pull request (shown on its card and git panel)")
    .option('--no-pr', "Unlink the task's pull request")
    .option('--issue <url>', 'Link the issue the task works on')
    .option('--no-issue', "Unlink the task's issue")
    .option(
      '--needs-attention',
      'Flag the task as needing you: unread and not acknowledged (Needs you while its agent is stopped)'
    )
    .option('--no-needs-attention', 'Acknowledge the task: clears unread, Needs you → Idle')
    .option(
      '--force',
      'With a done/canceled --status: complete even while an agent of the task is mid-reply (completion stops every agent)'
    )
    .action(updateAction)

  // slay tasks progress
  cmd
    .command('progress <idOrValue> [value]')
    .description(
      'Set task progress 0-100. Use `<id> <value>` or `<value>` (id defaults to $SLAYZONE_TASK_ID).'
    )
    .action(progressAction)

  // slay tasks worktree
  cmd
    .command('worktree [id]')
    .description(
      'Create a git worktree for a task and link it (id prefix supported; defaults to $SLAYZONE_TASK_ID)'
    )
    .option('--branch <name>', 'New branch to create (default: the task title, slugged)')
    .option('--existing <branch>', 'Check out an existing branch instead of creating one')
    .option('--json', 'Output as JSON')
    .action(worktreeAction)

  // slay tasks archive
  cmd
    .command('archive <id>')
    .description('Archive a task — hidden from kanban but kept in DB (id prefix supported)')
    .action(archiveAction)

  // slay tasks delete
  cmd
    .command('delete <id>')
    .description('Permanently delete a task (id prefix supported)')
    .action(deleteAction)

  // slay tasks open
  cmd
    .command('open [id]')
    .description(
      'Open a task in the SlayZone app (id prefix supported; defaults to $SLAYZONE_TASK_ID)'
    )
    .option('--background', 'Open as background tab — do not switch focus or activate the tab')
    .option('--start', "Also start the task's main PTY (skip the idle gate)")
    .option('--no-wait', 'With --start: return immediately without waiting for the PTY to spawn')
    .option('--timeout <ms>', 'With --start: spawn wait timeout in milliseconds', '5000')
    .action(openAction)

  // slay tasks subtasks [id]
  cmd
    .command('subtasks [id]')
    .description('List subtasks of a task (id prefix supported; defaults to $SLAYZONE_TASK_ID)')
    .option('--json', 'Output as JSON')
    .action(subtasksAction)

  // slay tasks subtask-add <title>
  cmd
    .command('subtask-add <title>')
    .description('Add a subtask (parent defaults to $SLAYZONE_TASK_ID)')
    .option('--parent <id>', 'Parent task ID (defaults to $SLAYZONE_TASK_ID)')
    .option(
      '--no-control',
      "Do not make the agent creating it (in its own task) the subtask's orchestrator"
    )
    .option('--description <text>', 'Subtask description')
    .option('--status <status>', 'Initial status key')
    .option('--priority <n>', 'Priority 1-5', '3')
    .option('--assignee <who>', 'Assign to a hub user in the project: me, an email, or a user id')
    .option('--external-id <id>', 'External ID for deduplication (skips if already exists)')
    .option('--external-provider <provider>', 'External provider namespace', 'cli')
    .action(subtaskAddAction)

  // slay tasks search <query>
  cmd
    .command('search <query>')
    .description('Search tasks by title or description (includes subtasks)')
    .option('--project <name|id>', 'Filter by project name or ID')
    .option('--limit <n>', 'Max results', '50')
    .option('--json', 'Output as JSON')
    .action(searchAction)

  // slay tasks tag [taskId]
  cmd
    .command('tag [taskId]')
    .description('View or modify tags on a task (defaults to $SLAYZONE_TASK_ID)')
    .option('--set <names...>', 'Replace all tags with these (by name)')
    .option('--add <name>', 'Add a tag by name')
    .option('--remove <name>', 'Remove a tag by name')
    .option('--clear', 'Remove all tags')
    .option('--json', 'Output as JSON')
    .action(tagAction)

  // slay tasks blockers [id]
  cmd
    .command('blockers [id]')
    .description('View or modify tasks that block this task (defaults to $SLAYZONE_TASK_ID)')
    .option('--add <ids...>', 'Add blocking tasks by ID prefix')
    .option('--remove <ids...>', 'Remove blocking tasks by ID prefix')
    .option('--set <ids...>', 'Replace all blockers with these tasks')
    .option('--clear', 'Remove all blockers')
    .option(
      '--until <state>',
      'With --add/--set: what the blockers must reach to stop blocking (default: done) — ' +
        'stopped, needs-you or running (its agent), a column of its project, or a category'
    )
    .option('--any', 'With --add/--set: unblocked by the first blocker to get there')
    .option('--all', 'With --add/--set: unblocked once every blocker got there (the default)')
    .option('--json', 'Output as JSON')
    .action(blockersAction)

  // slay tasks blocking [id]
  cmd
    .command('blocking [id]')
    .description('List tasks that this task is blocking (defaults to $SLAYZONE_TASK_ID)')
    .option('--json', 'Output as JSON')
    .action(blockingAction)

  // slay tasks blocked [id]
  cmd
    .command('blocked [id]')
    .description('View or modify blocked status on a task (defaults to $SLAYZONE_TASK_ID)')
    .option('--on', 'Mark task as blocked')
    .option('--off', 'Unblock task (clears comment)')
    .option('--toggle', 'Toggle blocked state')
    .option('--comment <text>', 'Set blocked with comment (implies --on)')
    .option('--no-comment', 'Clear blocked comment only')
    .option(
      '--until <time>',
      'Set blocked until a time, then it comes back on its own (YYYY-MM-DD|ISO|+Nd|+Nh; implies --on)'
    )
    .option('--no-until', 'Clear the time only')
    .option('--json', 'Output as JSON')
    .action(blockedAction)

  cmd.addCommand(browserCommand())
  cmd.addCommand(artifactsSubcommand())
  cmd.addCommand(triageSubcommand())
  cmd.addCommand(findingsSubcommand())

  registerTaskTransfers(cmd)
  return cmd
}

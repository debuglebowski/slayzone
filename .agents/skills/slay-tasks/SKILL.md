---
name: slay-tasks
description: "Manage tasks, subtasks, tags, and templates via the slay CLI"
---

Task commands are the core of the slay CLI. Most commands accept an optional `[id]` argument identifying the task to act on. When omitted, it **auto-resolves** to your current task via `$SLAYZONE_TASK_ID` (**always** set in a task terminal). Trust the resolution: just run the command, don't check or echo the env vars, and pass an explicit task-id only when you deliberately target a different task. Commands that require a project (`--project`) default to `$SLAYZONE_PROJECT_ID` (also set automatically). All ID arguments support prefix matching — e.g. `a1b2` matches a full UUID starting with `a1b2`.

## Task lifecycle

- `slay tasks list [--project <name|id>] [--status <status>] [--done] [--limit <n>] [--json]` — list tasks.
  - `--status` filters by status key (resolved via the project's custom column config)
  - `--done` shows completed tasks across all projects using each project's column config; overrides `--status` if both given
  - Default limit: 100

- `slay tasks create <title> [--project <name|id>] [--description <text>] [--status <status>] [--triage] [--priority <1-5>] [--task-size-estimate <value>] [--agent-task-size-estimate <value>] [--due <date>] [--assignee <me|email|user-id>] [--template <name|id>] [--external-id <id>] [--external-provider <provider>]` — create a task. `--assignee` takes a hub user in the project (hub with login): `me`, an email, or a user id.
  - `--project` defaults to `$SLAYZONE_PROJECT_ID`
  - If `--template` is omitted, the project's default template auto-applies (if one exists). Templates set agent, initial status, priority, and provider config
  - `--external-id` enables idempotent creation: if a task with the same `(project, provider, external_id)` exists, prints "Exists" and exits cleanly — useful for sync scripts
  - Reference artifacts in descriptions via `[title](artifact:<artifact-id>)`
  - `--triage` lands the task in the project's triage column (Triage by default) for someone to accept or decline in the Triage view. Without `--status`, a task from the CLI also lands there when the project's "New external tasks land in Triage" setting is on

- `slay tasks view [id] [--json]` — show task details including status, priority, description, tags, subtasks, and its worktree / base dir (read from its computer).

- `slay tasks update [id] [--project <name|id>] [--title <title>] [--description <text>] [--append-description <text>] [--status <status>] [--priority <1-5>] [--task-size-estimate <value>] [--no-task-size-estimate] [--agent-task-size-estimate <value>] [--task-progress <0-100>] [--current-turn-time-estimate <duration>] [--no-current-turn-time-estimate] [--next-turn-time-estimate <duration>] [--no-next-turn-time-estimate] [--due <date>] [--no-due] [--parent <id>] [--no-parent] [--controlled-by <id>] [--no-controlled-by] [--assignee <me|email|user-id>] [--no-assignee] [--permanent] [--agent <mode>] [--worktree-path <path>] [--no-worktree-path] [--pr <url>] [--no-pr] [--issue <url>] [--no-issue] [--needs-attention] [--no-needs-attention] [--force]` — update a task. `--controlled-by` sets the task's orchestrator (the task that controls it; it waits for it with `slay agent wait --controlled`, see slay-orchestrate). `--agent` switches the task's agent (e.g. `claude-code`, `codex`, `claude-chat`): stops the running one and starts a fresh conversation. A done/canceled `--status` stops every agent of the task and is refused while one is mid-reply unless `--force` (same as `tasks done`); a done one closes its tab.
  - `--append-description` adds text after a newline separator (mutually exclusive with `--description`)
  - `--no-due` clears the due date
  - `--task-size-estimate` is the size of the whole task, on the project's estimate scale (Project settings › Tasks › Estimates): a number (exponential 1/2/4/8/16, fibonacci 1/2/3/5/8, linear 1-5) or a size `XS`-`XL` on a t-shirt scale. Refused while the project has estimates off. `--no-task-size-estimate` clears it. `tasks view` / `tasks list` show it (`task_size_estimate`, `task_size_estimate_label` in `--json`). New projects use the t-shirt scale
  - `--agent-task-size-estimate <value>` sets the task size estimate as the task's agent (same values; not with `--task-size-estimate`). Size your own task with it once you know the work, and resize it when the work changes. A person's estimate is kept (the command says so); yours is marked as the agent's. Slay Mode's Smart order reads the size: a finished XS–XL task takes the user about 2/5/15/30/60 min to review
  - `--task-progress <0-100>` is the share of the whole task done (same as `slay tasks progress`). Moving the task to a done status sets it to 100
  - `--current-turn-time-estimate <duration>` (`45`, `90m`, `1.5h`; 1 min – 24 h) says how long your current turn still runs, from now. Set it at the start of a turn longer than ~5 min and again if it slips; the task shows a countdown. Cleared when the turn ends; `--no-current-turn-time-estimate` clears it
  - `--next-turn-time-estimate <duration>` (same values) says how long you'll work alone once the user answers your current wait (a question, a plan to approve, a permission). Set it just before you stop to wait; Slay Mode's Smart order puts waits that unblock long turns early. When your next turn starts it becomes that turn's current turn time estimate; `--no-next-turn-time-estimate` clears it
  - Old names still work: `--estimate`, `--no-estimate`, `--agent-estimate`, `--next-run`, `--no-next-run`
  - `--parent <id>` reparents under another task in the same project; `--no-parent` makes it top-level
  - `--permanent` converts a temporary task to a real task
  - `--worktree-path <path>` links an existing git worktree of one of the project's repos (parent branch and repo derived from it)
  - `--no-worktree-path` unlinks the task's worktree (deletes nothing), e.g. after its folder was deleted and its agent fails to start; the agent then runs in the project folder
  - `--pr <url>` links the task's pull request (a PR you opened with `gh pr create`: link it here so the task shows it); `--no-pr` unlinks it
  - `--issue <url>` links the issue the task works on (shown as a chip after its title); `--no-issue` unlinks it
  - `--needs-attention` marks the task unread (its card shows the unread dot); `--no-needs-attention` marks it read. Neither moves it in or out of Needs you: the user's Needs you rules decide that (by default: a task in In progress or Review whose agent isn't working, or one whose agent asks; never a done, snoozed or blocked one). To take a task out of Needs you, change what the rules read: `--status` (e.g. back to Todo), `slay tasks snooze`, `slay tasks blocked --on` or `slay tasks done`

- `slay tasks progress <idOrValue> [value]` — set task progress: the share of the whole task done (integer 0-100).
  - Two-arg form: `slay tasks progress <id> <value>`
  - One-arg form: `slay tasks progress <value>` — id defaults to `$SLAYZONE_TASK_ID`

- `slay tasks done [id] [--no-close] [--force] [--remove-worktree | --keep-worktree] [--discard-changes] [--close-pr | --merge-pr | --keep-pr] [--merge-strategy squash|merge|rebase]` — mark task complete using the project's configured "done" status. Completing stops every agent of the task, so it is refused while any of them is mid-reply — including your own, when you complete your own task — unless `--force`. Completing your own task with `--force` ends your session immediately: make it your last action.
  - What is linked: without these flags it follows the user's saved Done defaults (the desktop Done dialog's "Don't ask again"); a default of "ask" touches nothing and prints a note. Order: the PR first (a failure refuses the Done), then the done status (stops the agents), then the worktree — once every agent of the task has exited, so it finishes even when you complete your own task.
  - `--remove-worktree` removes the task's worktree. Refused when that loses work (uncommitted changes, or commits on no branch, tag or remote) unless `--discard-changes`. Commits kept on a branch are not lost: it removes and notes the branch (branches are never deleted). A worktree another open task uses is always kept.
  - `--close-pr` / `--merge-pr` close or merge the task's open PR (`--merge-strategy`, default squash). Merge is refused for a draft or conflicting PR (failing checks only warn). `--keep-worktree` / `--keep-pr` override a saved default.
  - Closes the task's tab in the app, as marking a task done anywhere does; `--no-close` keeps it open

- `slay tasks archive <id>` — hide from kanban but keep in database.
  - Use for tasks you don't need visible but want to preserve

- `slay tasks delete <id>` — permanently remove the task and all its data.

- `slay tasks open [id] [--background]` — focus the task in the SlayZone app window. `--background` adds the tab without switching focus or stealing OS window focus (use for bulk-dispatch flows).

- `slay tasks snooze [id] --until <time>` — snooze a task until a time (hidden from the board's columns and Slay Mode until it wakes, then unread). Replaces any snooze it had. To wait on other tasks, block on them (`slay tasks blockers`)
  - `--until <time>` (here, in `triage snooze` and in `blocked`) reads a time as the Snooze dialog does, English or Swedish: `"fri 9"`, `"tomorrow morning"`, `eod`, `"in 2h"`, `"next week"`, `"imorgon kl 14"`; or exactly: `+3d` / `+12h` from now, `YYYY-MM-DD` (08:00 local), an ISO time. A day alone means 08:00; a past time or text with no time is refused (exit 1)
- `slay tasks unsnooze [id]` — end the task's snooze now.

- `slay tasks search <query> [--project <name|id>] [--limit <n>] [--json]` — case-insensitive substring search across title and description.
  - Includes subtasks in results
  - Results ordered by most recently updated
  - Default limit: 50

## Triage

New work nobody has looked at yet sits in triage (a project's `triage` column, Triage by default): off the board, listed in the app's Triage view. Each action is one command; the hub decides the column.

- `slay tasks triage list [--project <name|id>] [--limit <n>] [--json]` — triage tasks of every project, newest first (snoozed ones left out).
- `slay tasks triage accept [id]` — accept: to the project's default column (Backlog by default).
- `slay tasks triage decline [id] [--reason <text>]` — decline: to canceled; the reason is kept in the task's history.
- `slay tasks triage duplicate [id] --of <id>` — mark a duplicate of another task: canceled, linked to it in history.
- `slay tasks triage snooze [id] --until <time>` — hide from triage until then (`--until` as in `slay tasks snooze`).
- Every action refuses a task that is not in triage.

## Worktrees

A task's git panel, PR and diff follow the checkout linked to the task. A worktree made with plain `git worktree add` is linked to no task, so the panel never shows it. Create worktrees through slay instead:

- `slay tasks worktree [id] [--branch <name>] [--existing <branch>] [--json]` — create a git worktree for the task and link it, like the git panel's "Branch to worktree". Runs on the task's computer, in the configured worktree folder, with the project's copy policy and setup script.
  - No flag: a new branch named after the task title
  - `--branch <name>` names the new branch; `--existing <branch>` checks out an existing one (e.g. a PR's branch)
  - Refused when the task already has a worktree
- A worktree that already exists: link it with `slay tasks update --worktree-path <path>`

## Findings

SlayZone notices work you did outside its own flow and offers it to the user as a yellow card on the task: a PR you opened, a branch switch in a shared project folder, a worktree no task links, and the links you printed (local servers, issues, PRs, other links). When the user hands them to you ("Let agent decide"), you get the list with each finding's id.

- `slay tasks findings list [--task <id>] [--all] [--json]` — the task's pending findings (`--all`: dismissed and handled ones too).
- `slay tasks findings link <id> [--task <id>] [--file <path>]...` — link a finding to the task, as the card's main action does: a PR or issue to the task's links, a worktree as the task's worktree, a branch switch moved to a worktree of the task (the shared folder goes back to its branch; `--file` for each uncommitted file that goes along, the rest stay). A local server or other link has nothing to link and is just marked handled.
- `slay tasks findings dismiss <id...> [--task <id>]` — never suggested again.
- Finding ids accept a unique prefix.

## Subtasks

- `slay tasks subtasks [id] [--json]` — list subtasks of a task.

- `slay tasks subtask-add <title> [--parent <id>] [--description <text>] [--status <status>] [--priority <1-5>] [--assignee <me|email|user-id>] [--external-id <id>] [--external-provider <provider>] [--no-control]` — add a subtask. Added by an agent under its own task, the subtask is controlled by that task (its orchestrator); `--no-control` opts out.
  - `--parent` defaults to `$SLAYZONE_TASK_ID`
  - Subtask inherits the parent's agent
  - `--external-id` deduplication works the same as task creation

## Blocking

Two independent blocking mechanisms: dependency-based blockers (task A blocks task B) and a standalone `is_blocked` flag with optional comment.

- `slay tasks blockers [id] [--add <ids...>] [--remove <ids...>] [--set <ids...>] [--clear] [--until <state>] [--any | --all] [--json]` — view or modify dependency blockers — tasks that must reach a state (default: done) before this one.
  - Without write flags, lists current blockers, each with what it waits for and whether it got there
  - `--until <state>` (with `--add`/`--set`): what the blockers must reach — a status of the blocker's project (`review`), a category (`completed`, `started`), or where its agent stands (`agent:stopped`, `agent:needs-you`, `agent:running`). Prefix `status:` / `category:` when a name is ambiguous. Different states for different blockers: one `--add` per state
  - The hub clears a blocker once it gets there (or is deleted/archived): it stays listed but no longer blocks. When the last one clears (and the task is not `blocked --on`), the task becomes unread
  - `--any` (with `--add`/`--set`): unblocked by the first blocker to get there (the rest count as cleared); `--all` (default): once every one got there
  - A task cannot block itself

- `slay tasks blocking [id] [--json]` — list tasks that this task is blocking.

- `slay tasks blocked [id] [--on] [--off] [--toggle] [--comment <text>] [--no-comment] [--until <time>] [--no-until] [--json]` — view or modify the `is_blocked` flag.
  - `--on` / `--off` / `--toggle` set state
  - `--comment <text>` sets blocked with a note (implies `--on`)
  - `--no-comment` clears only the comment
  - `--until <time>` (read as in `slay tasks snooze`) sets blocked until then (implies `--on`): the hub lifts the block at that time and the task becomes unread (unless a blocker task still blocks it). `--no-until` drops only the time; `--off` clears it too
  - When the hub clears a task's last blocker, or lifts it at its time, the blocked comment goes with it
  - Blocking a task (flag or blocker) marks it read and holds it out of Needs you while it stays blocked (an agent asking still needs the user). Unblocking it by hand (`--off`, removing its last blocker) makes it unread; the Needs you rules then decide whether it needs the user

## Task tags

Tags are project-scoped — a tag name must exist in the project before it can be applied to a task.

- `slay tasks tag [taskId] [--json]` — show current tags on a task.
- `slay tasks tag [taskId] --set <name1> [name2...]` — replace all tags with the given names.
- `slay tasks tag [taskId] --add <name>` — add a tag.
  - Idempotent — no error if already present
- `slay tasks tag [taskId] --remove <name>` — remove a tag by name.
- `slay tasks tag [taskId] --clear` — remove all tags from the task.

## Project tags

- `slay tags list [--project <name|id>] [--json]` — list all tags in a project.
  - `--project` defaults to `$SLAYZONE_PROJECT_ID`

- `slay tags create <name> [--project <name|id>] [--color <hex>] [--text-color <hex>]` — create a new tag.
  - `--project` defaults to `$SLAYZONE_PROJECT_ID`
  - Color defaults to #6366f1, text color to #ffffff

- `slay tags delete <id>` — delete a tag.

## Templates

Templates define defaults for new tasks: agent, status, priority, provider config, panel visibility, and browser tabs.

- `slay templates list [--project <name|id>] [--json]` — list templates.
  - `--project` defaults to `$SLAYZONE_PROJECT_ID`
  - Shows which one is the project default

- `slay templates view <id> [--json]` — view template details including all configured defaults.

- `slay templates create <name> [--project <name|id>] [--agent <mode>] [--priority <1-5>] [--status <status>] [--default] [--description <text>]` — create a template.
  - `--project` defaults to `$SLAYZONE_PROJECT_ID`
  - `--default` makes it the project default, clearing any existing default (transactional)

- `slay templates update <id> [--name <n>] [--agent <m>] [--priority <1-5>] [--status <s>] [--default] [--no-default] [--description <text>]` — update a template.
  - `--default` clears all other defaults
  - `--no-default` unsets only this template's default flag

- `slay templates delete <id>` — delete a template.

## Move and copy

- `slay tasks move [id] --project <name|id> [--hub <hub>] [--no-subtasks] [--no-sessions] [--no-wait] [--json]`
- `slay tasks copy [id] --project <name|id> [--hub <hub>] [--title <title>] [--no-subtasks] [--no-wait] [--json]`
- `slay projects move <project> --hub <hub> [--no-sessions] [--no-wait] [--json]`
- `slay projects copy <project> [--hub <hub>] [--name <name>] [--no-wait] [--json]`
- `slay tasks moves [list] [--json]` — task and project transfer journals.
- `slay tasks moves pause|resume|cancel <id>` — ask the app to control a transfer.

Destination `--hub` is an app-connected hub's ID or exact label. To choose a source hub, put the root option first: `slay --hub <source> tasks copy … --hub <destination>`.
Same-hub operations execute through REST. Cross-hub operations queue durably on the source; a running app connected to both hubs resolves the destination and drives the existing transfer engine. Commands wait for completion by default; `--no-wait` returns the journal ID. A queued command waits for an app to connect.
Copies assign new project/task/tab/artifact IDs, carry subtasks and files, remap internal blockers, and drop blockers outside the copied set. Chats start fresh; originals keep their sessions and remain writable. Integration-linked projects/tasks must be unlinked first. Existing Duplicate task behavior stays available in the UI.

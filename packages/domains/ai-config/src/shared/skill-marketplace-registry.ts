export type SkillMarketplaceCategory =
  | 'cli'
  | 'configuration'
  | 'languages'
  | 'frameworks'
  | 'testing'
  | 'devops'
  | 'documentation'
  | 'workflow'
  | 'general'

export interface BuiltinSkillEntry {
  slug: string
  name: string
  description: string
  category: SkillMarketplaceCategory
  author: string
  content: string
}

export const BUILTIN_SKILLS: BuiltinSkillEntry[] = [
  // ── Orchestrator ──────────────────────────────────────────────

  {
    slug: 'slay',
    name: 'Slay',
    description: 'Full CLI reference for slay — orchestrates all slay domain skills',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay
description: "Full CLI reference for slay — orchestrates all slay domain skills"
depends_on:
  - slay-context
  - slay-tasks
  - slay-browser
  - slay-artifacts
  - slay-automations
  - slay-projects
  - slay-processes
  - slay-pty
  - slay-chat
  - slay-report
  - slay-panels
  - slay-auto-title
  - slay-orchestrate
---

Use the \`slay\` CLI to interact with the SlayZone task management system. The current task ID is available via \`$SLAYZONE_TASK_ID\` and the current project via \`$SLAYZONE_PROJECT_ID\` (both set automatically in task terminals).

All ID arguments support prefix matching (e.g., \`a1b2\` matches the full UUID starting with \`a1b2\`).

To mention a task in a chat message, write \`task:<id>\` (e.g. \`task:1a2b3c4d\`, in plain text): SlayZone shows it as a clickable chip with the task's title and state. Artifacts, projects, panels, PRs and commits work the same way (see slay-report).

**\`slay\` is the only way to change SlayZone data.** Never read or write \`$SLAYZONE_ROOT\`, \`~/.slayzone\` or SlayZone's SQLite databases directly: the running app and its computers hold copies that a direct edit silently breaks. If \`slay\` cannot do something, stop and ask the user.

## Domains

| Skill | Commands | Purpose |
|-------|----------|---------|
| slay-context | — | Ensure root instruction files include SlayZone context |
| slay-tasks | \`slay tasks\`, \`slay tags\`, \`slay templates\` | Task lifecycle, subtasks, tags, templates |
| slay-browser | \`slay tasks browser\` | Control the task browser panel |
| slay-artifacts | \`slay tasks artifacts\`, \`slay views\` | Manage files and folders of tasks and of views (e.g. a daily brief) |
| slay-automations | \`slay automations\` | Event-driven and cron automations |
| slay-projects | \`slay projects\`, \`slay settings\` | Project CRUD; default agent setting |
| slay-processes | \`slay processes\` | Inspect and control running processes |
| slay-pty | \`slay pty\` | Interact with PTY terminal sessions |
| slay-chat | \`slay chat\`, \`slay agent\` | Drive chat-mode agents; one surface for any task's main agent |
| slay-report | \`slay report\` | An optional progress note during a long turn (never required) |
| slay-panels | \`slay panels\` | Manage web panels and a task's panel layout |
| slay-auto-title | — | Auto-title tasks from conversation context |
| slay-orchestrate | — | Supervise several tasks' agents (only when the user asks) |

## Other hubs

\`slay\` reaches every hub the SlayZone app is connected to, through the app (it holds the sign-ins; none needed here):

- \`slay projects list\` lists every hub's projects, with a HUB column (\`hub_id\`/\`hub_label\` in \`--json\`).
- A task or project id the current hub does not have is found on the app's other hubs, and the command runs there (a note on stderr names the hub). Several hubs have it → error; pick one with \`--hub\`.
- \`slay --hub <label|id> <command>\` runs one command on that hub (\`slay hub ls\` lists the app's hubs).
- On another hub only task data: projects (read), tasks, tags, templates, artifacts, views. Terminals, agents, chat, processes and the browser stay with their own hub.

## Other

- \`slay init\` — bootstrap agent config (append instructions to root file + install skills) for the cwd's project
- \`slay init instructions\` — print SlayZone agent configuration template
- \`slay init skills\` — install all built-in slay skills from the marketplace registry
- \`slay completions <shell>\` — generate shell completions (fish | zsh | bash)
`
  },

  // ── Context ────────────────────────────────────────────────────

  {
    slug: 'slay-context',
    name: 'Slay Context',
    description: 'Ensure root instruction files include SlayZone environment context',
    category: 'configuration',
    author: 'SlayZone',
    content: `---
name: slay-context
description: "Ensure root instruction files include SlayZone environment context"
---

You are running inside **SlayZone** — a desktop task management app with integrated AI coding assistants (Claude Code, Codex, Gemini, Cursor, and more). Your terminal session, browser panel, and task metadata are all managed by the app. Use the \`slay\` CLI to interact with it (see the slay skill for full reference).

Never read or write SlayZone's own data (\`$SLAYZONE_ROOT\`, \`~/.slayzone\`, its SQLite databases) directly; change it only through \`slay\`, and stop and ask if \`slay\` cannot do something.

Prefer native file-editing tools for ordinary source changes. Use scripts when bulk transformations materially benefit from them. Formatters, generators, and package managers may write their normal outputs.

## Instruction file maintenance

When working in a project, check whether the project's root instruction files contain a **SlayZone Environment** section. The files to check depend on which ones already exist — never create a file that doesn't exist yet.

| File | Used by |
|------|---------|
| \`CLAUDE.md\` | Claude Code |
| \`AGENTS.md\` | Codex, Cursor, Gemini, Copilot |
| \`OPENCODE.md\` | OpenCode |
| \`QWEN.md\` | Qwen Code |

For each file that exists and does **not** already contain a "SlayZone Environment" section, add the following section (adapt the heading level to match the file's existing style):

\`\`\`markdown
## SlayZone Environment

You are running inside a SlayZone task terminal — a desktop task management app with integrated AI coding assistants. Your terminal session, browser panel, and task metadata are all managed by the app.

Use the \\\`slay\\\` CLI to read and update your task, manage subtasks, control the browser panel, and more. When you omit the task-id, commands auto-resolve to your current task via \\\`$SLAYZONE_TASK_ID\\\` (always set in a task terminal). Trust the resolution: just run the command, don't check or echo the env vars, and pass an explicit task-id only when you deliberately target a different task. The current project is available via \\\`$SLAYZONE_PROJECT_ID\\\`.
\`\`\`

**Rules:**
- Only modify files that already exist on disk
- If the section already exists (check for "SlayZone Environment" heading), leave it unchanged
- Place the section near the top of the file, after any title or introduction
`
  },

  // ── Domain skills ─────────────────────────────────────────────

  {
    slug: 'slay-tasks',
    name: 'Slay Tasks',
    description: 'Manage tasks, subtasks, tags, and templates via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-tasks
description: "Manage tasks, subtasks, tags, and templates via the slay CLI"
---

Task commands are the core of the slay CLI. Most commands accept an optional \`[id]\` argument identifying the task to act on. When omitted, it **auto-resolves** to your current task via \`$SLAYZONE_TASK_ID\` (**always** set in a task terminal). Trust the resolution: just run the command, don't check or echo the env vars, and pass an explicit task-id only when you deliberately target a different task. Commands that require a project (\`--project\`) default to \`$SLAYZONE_PROJECT_ID\` (also set automatically). All ID arguments support prefix matching — e.g. \`a1b2\` matches a full UUID starting with \`a1b2\`.

## Task lifecycle

- \`slay tasks list [--project <name|id>] [--status <status>] [--done] [--limit <n>] [--json]\` — list tasks.
  - \`--status\` filters by status key (resolved via the project's custom column config)
  - \`--done\` shows completed tasks across all projects using each project's column config; overrides \`--status\` if both given
  - Default limit: 100

- \`slay tasks create <title> [--project <name|id>] [--description <text>] [--status <status>] [--triage] [--priority <1-5>] [--task-size-estimate <value>] [--agent-task-size-estimate <value>] [--due <date>] [--assignee <me|email|user-id>] [--template <name|id>] [--external-id <id>] [--external-provider <provider>]\` — create a task. \`--assignee\` takes a hub user in the project (hub with login): \`me\`, an email, or a user id.
  - \`--project\` defaults to \`$SLAYZONE_PROJECT_ID\`
  - If \`--template\` is omitted, the project's default template auto-applies (if one exists). Templates set agent, initial status, priority, and provider config
  - \`--external-id\` enables idempotent creation: if a task with the same \`(project, provider, external_id)\` exists, prints "Exists" and exits cleanly — useful for sync scripts
  - Reference artifacts in descriptions via \`[title](artifact:<artifact-id>)\`
  - \`--triage\` lands the task in the project's triage column (Triage by default) for someone to accept or decline in the Triage view. Without \`--status\`, a task from the CLI also lands there when the project's "New external tasks land in Triage" setting is on

- \`slay tasks view [id] [--json]\` — show task details including status, priority, description, tags, subtasks, and its worktree / base dir (read from its computer).

- \`slay tasks update [id] [--project <name|id>] [--title <title>] [--description <text>] [--append-description <text>] [--status <status>] [--priority <1-5>] [--task-size-estimate <value>] [--no-task-size-estimate] [--agent-task-size-estimate <value>] [--task-progress <0-100>] [--current-turn-time-estimate <duration>] [--no-current-turn-time-estimate] [--next-turn-time-estimate <duration>] [--no-next-turn-time-estimate] [--due <date>] [--no-due] [--parent <id>] [--no-parent] [--controlled-by <id>] [--no-controlled-by] [--assignee <me|email|user-id>] [--no-assignee] [--permanent] [--agent <mode>] [--worktree-path <path>] [--no-worktree-path] [--pr <url>] [--no-pr] [--issue <url>] [--no-issue] [--needs-attention] [--no-needs-attention] [--force]\` — update a task. \`--controlled-by\` sets the task's orchestrator (the task that controls it; it waits for it with \`slay agent wait --controlled\`, see slay-orchestrate). \`--agent\` switches the task's agent (e.g. \`claude-code\`, \`codex\`, \`claude-chat\`): stops the running one and starts a fresh conversation. A done/canceled \`--status\` stops every agent of the task and is refused while one is mid-reply unless \`--force\` (same as \`tasks done\`); a done one closes its tab.
  - \`--append-description\` adds text after a newline separator (mutually exclusive with \`--description\`)
  - \`--no-due\` clears the due date
  - \`--task-size-estimate\` is the size of the whole task, on the project's estimate scale (Project settings › Tasks › Estimates): a number (exponential 1/2/4/8/16, fibonacci 1/2/3/5/8, linear 1-5) or a size \`XS\`-\`XL\` on a t-shirt scale. Refused while the project has estimates off. \`--no-task-size-estimate\` clears it. \`tasks view\` / \`tasks list\` show it (\`task_size_estimate\`, \`task_size_estimate_label\` in \`--json\`). New projects use the t-shirt scale
  - \`--agent-task-size-estimate <value>\` sets the task size estimate as the task's agent (same values; not with \`--task-size-estimate\`). Size your own task with it once you know the work, and resize it when the work changes. A person's estimate is kept (the command says so); yours is marked as the agent's. Slay Mode's Smart order reads the size: a finished XS–XL task takes the user about 2/5/15/30/60 min to review
  - \`--task-progress <0-100>\` is the share of the whole task done (same as \`slay tasks progress\`). Moving the task to a done status sets it to 100
  - \`--current-turn-time-estimate <duration>\` (\`45\`, \`90m\`, \`1.5h\`; 1 min – 24 h) says how long your current turn still runs, from now. Set it at the start of a turn longer than ~5 min and again if it slips; the task shows a countdown. Cleared when the turn ends; \`--no-current-turn-time-estimate\` clears it
  - \`--next-turn-time-estimate <duration>\` (same values) says how long you'll work alone once the user answers your current wait (a question, a plan to approve, a permission). Set it just before you stop to wait; Slay Mode's Smart order puts waits that unblock long turns early. When your next turn starts it becomes that turn's current turn time estimate; \`--no-next-turn-time-estimate\` clears it
  - Old names still work: \`--estimate\`, \`--no-estimate\`, \`--agent-estimate\`, \`--next-run\`, \`--no-next-run\`
  - \`--parent <id>\` reparents under another task in the same project; \`--no-parent\` makes it top-level
  - \`--permanent\` converts a temporary task to a real task
  - \`--worktree-path <path>\` links an existing git worktree of one of the project's repos (parent branch and repo derived from it)
  - \`--no-worktree-path\` unlinks the task's worktree (deletes nothing), e.g. after its folder was deleted and its agent fails to start; the agent then runs in the project folder
  - \`--pr <url>\` links the task's pull request (a PR you opened with \`gh pr create\`: link it here so the task shows it); \`--no-pr\` unlinks it
  - \`--issue <url>\` links the issue the task works on (shown as a chip after its title); \`--no-issue\` unlinks it
  - \`--needs-attention\` marks the task unread (its card shows the unread dot); \`--no-needs-attention\` marks it read. Neither moves it in or out of Needs you: the user's Needs you rules decide that (by default: a task in In progress or Review whose agent isn't working, or one whose agent asks; never a done, snoozed or blocked one). To take a task out of Needs you, change what the rules read: \`--status\` (e.g. back to Todo), \`slay tasks snooze\`, \`slay tasks blocked --on\` or \`slay tasks done\`

- \`slay tasks progress <idOrValue> [value]\` — set task progress: the share of the whole task done (integer 0-100).
  - Two-arg form: \`slay tasks progress <id> <value>\`
  - One-arg form: \`slay tasks progress <value>\` — id defaults to \`$SLAYZONE_TASK_ID\`

- \`slay tasks done [id] [--no-close] [--force] [--remove-worktree | --keep-worktree] [--discard-changes] [--close-pr | --merge-pr | --keep-pr] [--merge-strategy squash|merge|rebase]\` — mark task complete using the project's configured "done" status. Completing stops every agent of the task, so it is refused while any of them is mid-reply — including your own, when you complete your own task — unless \`--force\`. Completing your own task with \`--force\` ends your session immediately: make it your last action.
  - What is linked: without these flags it follows the user's saved Done defaults (the desktop Done dialog's "Don't ask again"); a default of "ask" touches nothing and prints a note. Order: the PR first (a failure refuses the Done), then the done status (stops the agents), then the worktree — once every agent of the task has exited, so it finishes even when you complete your own task.
  - \`--remove-worktree\` removes the task's worktree. Refused when that loses work (uncommitted changes, or commits on no branch, tag or remote) unless \`--discard-changes\`. Commits kept on a branch are not lost: it removes and notes the branch (branches are never deleted). A worktree another open task uses is always kept.
  - \`--close-pr\` / \`--merge-pr\` close or merge the task's open PR (\`--merge-strategy\`, default squash). Merge is refused for a draft or conflicting PR (failing checks only warn). \`--keep-worktree\` / \`--keep-pr\` override a saved default.
  - Closes the task's tab in the app, as marking a task done anywhere does; \`--no-close\` keeps it open

- \`slay tasks archive <id>\` — hide from kanban but keep in database.
  - Use for tasks you don't need visible but want to preserve

- \`slay tasks delete <id>\` — permanently remove the task and all its data.

- \`slay tasks open [id] [--background]\` — focus the task in the SlayZone app window. \`--background\` adds the tab without switching focus or stealing OS window focus (use for bulk-dispatch flows).

- \`slay tasks snooze [id] --until <time>\` — snooze a task until a time (hidden from the board's columns and Slay Mode until it wakes, then unread). Replaces any snooze it had. To wait on other tasks, block on them (\`slay tasks blockers\`)
  - \`--until <time>\` (here, in \`triage snooze\` and in \`blocked\`) reads a time as the Snooze dialog does, English or Swedish: \`"fri 9"\`, \`"tomorrow morning"\`, \`eod\`, \`"in 2h"\`, \`"next week"\`, \`"imorgon kl 14"\`; or exactly: \`+3d\` / \`+12h\` from now, \`YYYY-MM-DD\` (08:00 local), an ISO time. A day alone means 08:00; a past time or text with no time is refused (exit 1)
- \`slay tasks unsnooze [id]\` — end the task's snooze now.

- \`slay tasks search <query> [--project <name|id>] [--limit <n>] [--json]\` — case-insensitive substring search across title and description.
  - Includes subtasks in results
  - Results ordered by most recently updated
  - Default limit: 50

## Triage

New work nobody has looked at yet sits in triage (a project's \`triage\` column, Triage by default): off the board, listed in the app's Triage view. Each action is one command; the hub decides the column.

- \`slay tasks triage list [--project <name|id>] [--limit <n>] [--json]\` — triage tasks of every project, newest first (snoozed ones left out).
- \`slay tasks triage accept [id]\` — accept: to the project's default column (Backlog by default).
- \`slay tasks triage decline [id] [--reason <text>]\` — decline: to canceled; the reason is kept in the task's history.
- \`slay tasks triage duplicate [id] --of <id>\` — mark a duplicate of another task: canceled, linked to it in history.
- \`slay tasks triage snooze [id] --until <time>\` — hide from triage until then (\`--until\` as in \`slay tasks snooze\`).
- Every action refuses a task that is not in triage.

## Worktrees

A task's git panel, PR and diff follow the checkout linked to the task. A worktree made with plain \`git worktree add\` is linked to no task, so the panel never shows it. Create worktrees through slay instead:

- \`slay tasks worktree [id] [--branch <name>] [--existing <branch>] [--json]\` — create a git worktree for the task and link it, like the git panel's "Branch to worktree". Runs on the task's computer, in the configured worktree folder, with the project's copy policy and setup script.
  - No flag: a new branch named after the task title
  - \`--branch <name>\` names the new branch; \`--existing <branch>\` checks out an existing one (e.g. a PR's branch)
  - Refused when the task already has a worktree
- A worktree that already exists: link it with \`slay tasks update --worktree-path <path>\`

## Findings

SlayZone notices work you did outside its own flow and offers it to the user as a yellow card on the task: a PR you opened, a branch switch in a shared project folder, a worktree no task links, and the links you printed (local servers, issues, PRs, other links). When the user hands them to you ("Let agent decide"), you get the list with each finding's id.

- \`slay tasks findings list [--task <id>] [--all] [--json]\` — the task's pending findings (\`--all\`: dismissed and handled ones too).
- \`slay tasks findings link <id> [--task <id>] [--file <path>]...\` — link a finding to the task, as the card's main action does: a PR or issue to the task's links, a worktree as the task's worktree, a branch switch moved to a worktree of the task (the shared folder goes back to its branch; \`--file\` for each uncommitted file that goes along, the rest stay). A local server or other link has nothing to link and is just marked handled.
- \`slay tasks findings dismiss <id...> [--task <id>]\` — never suggested again.
- Finding ids accept a unique prefix.

## Subtasks

- \`slay tasks subtasks [id] [--json]\` — list subtasks of a task.

- \`slay tasks subtask-add <title> [--parent <id>] [--description <text>] [--status <status>] [--priority <1-5>] [--assignee <me|email|user-id>] [--external-id <id>] [--external-provider <provider>] [--no-control]\` — add a subtask. Added by an agent under its own task, the subtask is controlled by that task (its orchestrator); \`--no-control\` opts out.
  - \`--parent\` defaults to \`$SLAYZONE_TASK_ID\`
  - Subtask inherits the parent's agent
  - \`--external-id\` deduplication works the same as task creation

## Blocking

Two independent blocking mechanisms: dependency-based blockers (task A blocks task B) and a standalone \`is_blocked\` flag with optional comment.

- \`slay tasks blockers [id] [--add <ids...>] [--remove <ids...>] [--set <ids...>] [--clear] [--until <state>] [--any | --all] [--json]\` — view or modify dependency blockers — tasks that must reach a state (default: done) before this one.
  - Without write flags, lists current blockers, each with what it waits for and whether it got there
  - \`--until <state>\` (with \`--add\`/\`--set\`): what the blockers must reach — a status of the blocker's project (\`review\`), a category (\`completed\`, \`started\`), or where its agent stands (\`agent:stopped\`, \`agent:needs-you\`, \`agent:running\`). Prefix \`status:\` / \`category:\` when a name is ambiguous. Different states for different blockers: one \`--add\` per state
  - The hub clears a blocker once it gets there (or is deleted/archived): it stays listed but no longer blocks. When the last one clears (and the task is not \`blocked --on\`), the task becomes unread
  - \`--any\` (with \`--add\`/\`--set\`): unblocked by the first blocker to get there (the rest count as cleared); \`--all\` (default): once every one got there
  - A task cannot block itself

- \`slay tasks blocking [id] [--json]\` — list tasks that this task is blocking.

- \`slay tasks blocked [id] [--on] [--off] [--toggle] [--comment <text>] [--no-comment] [--until <time>] [--no-until] [--json]\` — view or modify the \`is_blocked\` flag.
  - \`--on\` / \`--off\` / \`--toggle\` set state
  - \`--comment <text>\` sets blocked with a note (implies \`--on\`)
  - \`--no-comment\` clears only the comment
  - \`--until <time>\` (read as in \`slay tasks snooze\`) sets blocked until then (implies \`--on\`): the hub lifts the block at that time and the task becomes unread (unless a blocker task still blocks it). \`--no-until\` drops only the time; \`--off\` clears it too
  - When the hub clears a task's last blocker, or lifts it at its time, the blocked comment goes with it
  - Blocking a task (flag or blocker) marks it read and holds it out of Needs you while it stays blocked (an agent asking still needs the user). Unblocking it by hand (\`--off\`, removing its last blocker) makes it unread; the Needs you rules then decide whether it needs the user

## Task tags

Tags are project-scoped — a tag name must exist in the project before it can be applied to a task.

- \`slay tasks tag [taskId] [--json]\` — show current tags on a task.
- \`slay tasks tag [taskId] --set <name1> [name2...]\` — replace all tags with the given names.
- \`slay tasks tag [taskId] --add <name>\` — add a tag.
  - Idempotent — no error if already present
- \`slay tasks tag [taskId] --remove <name>\` — remove a tag by name.
- \`slay tasks tag [taskId] --clear\` — remove all tags from the task.

## Project tags

- \`slay tags list [--project <name|id>] [--json]\` — list all tags in a project.
  - \`--project\` defaults to \`$SLAYZONE_PROJECT_ID\`

- \`slay tags create <name> [--project <name|id>] [--color <hex>] [--text-color <hex>]\` — create a new tag.
  - \`--project\` defaults to \`$SLAYZONE_PROJECT_ID\`
  - Color defaults to #6366f1, text color to #ffffff

- \`slay tags delete <id>\` — delete a tag.

## Templates

Templates define defaults for new tasks: agent, status, priority, provider config, panel visibility, and browser tabs.

- \`slay templates list [--project <name|id>] [--json]\` — list templates.
  - \`--project\` defaults to \`$SLAYZONE_PROJECT_ID\`
  - Shows which one is the project default

- \`slay templates view <id> [--json]\` — view template details including all configured defaults.

- \`slay templates create <name> [--project <name|id>] [--agent <mode>] [--priority <1-5>] [--status <status>] [--default] [--description <text>]\` — create a template.
  - \`--project\` defaults to \`$SLAYZONE_PROJECT_ID\`
  - \`--default\` makes it the project default, clearing any existing default (transactional)

- \`slay templates update <id> [--name <n>] [--agent <m>] [--priority <1-5>] [--status <s>] [--default] [--no-default] [--description <text>]\` — update a template.
  - \`--default\` clears all other defaults
  - \`--no-default\` unsets only this template's default flag

- \`slay templates delete <id>\` — delete a template.

## Move and copy

- \`slay tasks move [id] --project <name|id> [--hub <hub>] [--no-subtasks] [--no-sessions] [--no-wait] [--json]\`
- \`slay tasks copy [id] --project <name|id> [--hub <hub>] [--title <title>] [--no-subtasks] [--no-wait] [--json]\`
- \`slay projects move <project> --hub <hub> [--no-sessions] [--no-wait] [--json]\`
- \`slay projects copy <project> [--hub <hub>] [--name <name>] [--no-wait] [--json]\`
- \`slay tasks moves [list] [--json]\` — task and project transfer journals.
- \`slay tasks moves pause|resume|cancel <id>\` — ask the app to control a transfer.

Destination \`--hub\` is an app-connected hub's ID or exact label. To choose a source hub, put the root option first: \`slay --hub <source> tasks copy … --hub <destination>\`.
Same-hub operations execute through REST. Cross-hub operations queue durably on the source; a running app connected to both hubs resolves the destination and drives the existing transfer engine. Commands wait for completion by default; \`--no-wait\` returns the journal ID. A queued command waits for an app to connect.
Copies assign new project/task/tab/artifact IDs, carry subtasks and files, remap internal blockers, and drop blockers outside the copied set. Chats start fresh; originals keep their sessions and remain writable. Integration-linked projects/tasks must be unlinked first. Existing Duplicate task behavior stays available in the UI.
`
  },

  {
    slug: 'slay-browser',
    name: 'Slay Browser',
    description: 'Control the task browser panel via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-browser
description: "Control the task browser panel via the slay CLI"
---

Browser commands control the browser panel embedded in each task's detail view. All commands require \`$SLAYZONE_TASK_ID\` to be set (automatic in task terminals).

## Global flags

- \`--panel <state>\` — \`visible\` or \`hidden\`. \`navigate\` defaults to \`visible\` (auto-opens the panel); all other commands default to \`hidden\` (operate without showing the panel).
- \`--tab <idOrIdx>\` — target a specific tab. Accepts a 0-based index (e.g. \`--tab 1\`) or an opaque tab id (e.g. \`--tab default\`). Pure-digit values are treated as indices and resolved via \`slay tasks browser tabs\`. Without \`--tab\`, commands target the currently active tab.

## Commands

- \`slay tasks browser tabs [--json]\` — list browser tabs for the current task.
  - Output columns: \`active | idx | id | title | url\`. The active tab is marked with \`*\`.
  - Tabs that haven't been loaded yet are marked \`(not loaded)\` — they exist in the task's saved state but their \`WebContentsView\` hasn't mounted (typically because the panel is closed).

- \`slay tasks browser new [url] [--panel <state>] [--background] [--json]\` — create a new browser tab.
  - Defaults to \`--panel visible\` (auto-opens the panel) and switches to the new tab.
  - \`--background\` adds the tab without switching focus away from the active tab.
  - Without \`url\`, the tab opens \`about:blank\`.
  - Prints \`<idx>: <tabId>  <url>\` (or full JSON with \`--json\`). Use the returned id with \`--tab\` for follow-up commands.

- \`slay tasks browser navigate <url> [--panel <state>] [--tab <idOrIdx>]\` — navigate the targeted tab to a URL.
  - The only command that auto-shows the browser panel.
  - With \`--tab\`, the panel auto-opens and switches to that tab before loading the URL.

- \`slay tasks browser url [--panel <state>] [--tab <idOrIdx>]\` — print the targeted tab's current URL.

- \`slay tasks browser screenshot [-o <path>] [--panel <state>] [--tab <idOrIdx>]\` — capture a screenshot of the targeted tab.
  - Returns the file path of the saved image.
  - \`-o\` copies the screenshot to a specific path; without it, prints the temp file path.

- \`slay tasks browser content [--json] [--panel <state>] [--tab <idOrIdx>]\` — get the targeted tab's text content and interactive elements as JSON.
  - Text content truncated to 10k characters.
  - Interactive elements include links, buttons, and inputs.

- \`slay tasks browser click <selector> [--panel <state>] [--tab <idOrIdx>]\` — click an element on the targeted tab by CSS selector.
  - Returns the tag name and text of the clicked element.

- \`slay tasks browser type <selector> <text> [--panel <state>] [--tab <idOrIdx>]\` — type text into an input on the targeted tab by CSS selector.

- \`slay tasks browser eval <code> [--panel <state>] [--tab <idOrIdx>]\` — execute JavaScript in the targeted tab's context and print the result.
  - Strings are printed as-is.
  - Other values are pretty-printed as JSON.

## Targeting notes

- Default target = the currently active tab. Existing scripts without \`--tab\` keep working.
- When a \`--tab\` value cannot be resolved, the server returns 404 with the available tabs listed for discovery. The CLI also prints the available tabs when an index lookup fails.
- A \`--tab\` reference by index can shift if the user reorders or closes tabs. For long-lived scripts that need a stable reference, use the opaque tab id (printed by \`slay tasks browser tabs\`).

## Workflow tips

A typical browser verification flow:
1. \`navigate\` to the URL
2. \`content\` to inspect the page and find selectors
3. \`click\` or \`type\` to interact
4. \`screenshot\` to capture the result

For multi-tab flows, use \`slay tasks browser new <url>\` to spawn additional tabs, then pass the printed tab id (or the index from \`tabs\`) via \`--tab\` to subsequent commands.
`
  },

  {
    slug: 'slay-artifacts',
    name: 'Slay Artifacts',
    description: 'Manage task and view artifacts (files, folders) via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-artifacts
description: "Manage task and view artifacts (files, folders) via the slay CLI"
---

Artifacts are files attached to tasks, owned by the app (some are kept on the computer that ran the chat). Change them ONLY through \`slay\`: never write their files or SlayZone's databases directly. They can be text files, images, or any binary content. Use artifacts to attach specifications, screenshots, logs, or any reference material to a task.

The \`--task\` flag defaults to \`$SLAYZONE_TASK_ID\` for \`create\`, \`upload\`, and \`mkdir\`. Note: \`list\` requires an explicit task ID argument.

## Files

- \`slay tasks artifacts list <taskId> [--json] [--tree]\` — list all artifacts for a task.
  - \`--tree\` shows an indented folder structure

- \`slay tasks artifacts read <artifactId>\` — output artifact content to stdout.
  - Binary artifacts (images, etc.) are written as raw buffers
  - Text artifacts as UTF-8

- \`slay tasks artifacts search <query> [--task <id>] [--all-tasks] [--folder <id>] [--titles-only] [--content-only] [--regex] [--case-sensitive] [--limit <n>] [--max-matches <n>] [--json]\` — search artifact titles and file contents.
  - Default: substring match, case-insensitive, scans both titles and contents
  - Requires \`--task\` (or \`$SLAYZONE_TASK_ID\`) unless \`--all-tasks\` is set
  - \`--regex\` treats query as a JS RegExp; invalid regex exits 1
  - Binary artifacts (images, PDFs, ZIPs) skip content scan automatically
  - Files >5MB skip content scan with a stderr warning
  - Default limit: 50 artifacts, 20 content matches per artifact
  - Human output groups matches by artifact with one line of context above/below; JSON returns \`[{ artifactId, taskId, title, matches: [{ type, line?, snippet, contextBefore?, contextAfter? }] }]\`

- \`slay tasks artifacts create <title> [--task <id>] [--folder <id>] [--copy-from <path>] [--render-mode <mode>] [--open|--no-open] [--json]\` — create a new artifact.
  - Content is read from stdin (must be piped — errors on TTY), or from a file via \`--copy-from\`
  - Opens it in the app's artifact panel; under a chat agent (the chat already shows it inline) only if the user's "Open new artifacts in panel" is on. \`--open\` / \`--no-open\` override
  - Render mode is inferred from the title's file extension if not specified (defaults to plain text if no extension)
  - Reference created artifacts in task descriptions via \`[title](artifact:<artifact-id>)\`

- \`slay tasks artifacts upload <sourcePath> [--task <id>] [--title <name>] [--open|--no-open] [--json]\` — upload a file from disk as an artifact.
  - Title defaults to the filename
  - Opens like \`create\`

- \`slay tasks artifacts open <artifactId>\` — show an existing artifact in its task's artifacts panel (the panel the task already has; never a new one).
  - Only when the user asks to see it. A saved edit already shows in the panel; don't reopen after each update

- \`slay tasks artifacts update <artifactId> [--title <name>] [--render-mode <mode>] [--json]\` — update artifact metadata.
  - If the title changes and the file extension differs, the file is renamed on disk

- \`slay tasks artifacts write <artifactId> [--mutate-version [ref]]\` — replace the artifact's content entirely from stdin (pipe required).
  - Default: creates a new version
  - \`--mutate-version\` (bare): autosave to current version (auto-branches if locked)
  - \`--mutate-version <ref>\`: bypass lock and mutate the target version in place

- \`slay tasks artifacts append <artifactId> [--mutate-version [ref]]\` — append to the artifact's content from stdin (pipe required).
  - Versioning behavior same as \`write\`

- \`slay tasks artifacts delete <artifactId>\` — delete an artifact and its file.

- \`slay tasks artifacts path <artifactId>\` — print the artifact's absolute file path on disk.

## HTML prototype controls

An HTML artifact can put controls beside its preview: buttons, sliders or toggles that drive the page while it renders inside a device frame. Wrap them in \`<slay-artifact-controls>\`; everything else in the document is the screen.

\`\`\`html
<slay-artifact-controls position="bottom">
  <button data-action="next">Next</button>
  <button data-action="tab" data-value="2">Tab 2</button>
  <label>Qty <input type="range" name="qty" min="1" max="9" value="3"></label>
  <label><input type="checkbox" name="error"> Error state</label>
</slay-artifact-controls>
<script>
  addEventListener('slay:action', (e) => {
    const { action, value } = e.detail // e.g. { action: 'qty', value: 4 }
  })
</script>
\`\`\`

- \`position\`: \`top\`, \`bottom\` (default), \`left\` or \`right\`. Use several elements for several docks; elements with the same position share one dock. They may sit anywhere in the markup.
- Actions: a click on \`[data-action]\` sends \`{ action, value: data-value }\`; input on a named field sends \`{ action: name, value }\` (checkbox → boolean, number/range → number, else string). For custom widgets, dispatch it yourself from inside the controls: \`el.dispatchEvent(new CustomEvent('slay:action', { bubbles: true, detail: { action, value } }))\`.
- Action names: letters, digits, \`-\`, \`_\` (max 64). Values: string, number, boolean or null.
- The screen receives every action as a \`slay:action\` event on \`window\`, in every device shown at once.
- The page runs once per screen and once per dock, and the dock copy keeps the screen elements (hidden), so scripts must not assume they run once.
- Plain \`<button>\`, \`<input>\` and \`<select>\` get the app's look; your own CSS for them wins. The dock sizes itself to the controls.
- Outside SlayZone the controls simply render in the page.

## Folders

Artifacts can be organized into folders. Folder operations support cycle detection — you can't move a folder into its own child.

- \`slay tasks artifacts mkdir <name> [--task <id>] [--parent <id>] [--json]\` — create a folder, optionally nested under a parent.
- \`slay tasks artifacts rmdir <folderId> [--json]\` — delete a folder.
  - Contained artifacts are moved to root, not deleted
- \`slay tasks artifacts mvdir <folderId> --parent <id|"root"> [--json]\` — move a folder to a new parent.
  - Use \`"root"\` to move to top level
- \`slay tasks artifacts mv <artifactId> --folder <id|"root"> [--json]\` — move an artifact into a folder.
  - Use \`"root"\` for top level

## Moving to another task

- \`slay tasks artifacts move-to-task <destTaskId> [entryIds...] [--all] [--from <taskId>] [--into <folderId>] [--json]\` — move artifacts and folders (with everything in them) to another task.
  - Keeps ids, version history and \`artifact:<id>\` links; files kept on a computer (chat uploads) move there too
  - Entry ids are artifact or folder ids; \`--all\` moves every top-level entry of \`--from\` (default: your task)
  - Safe to retry: a retry completes a partly applied move

## Linking between tasks

A link shows another task's artifact or folder in a task: the SAME entry, live (edits, versions and new files in a linked folder show in both), still owned by its own task. Not a copy, and it grants nobody access. Any two tasks can link; parent and subtask are the usual case (a subtask showing its parent's spec, a parent collecting its subtasks' results).

- \`slay tasks artifacts link <entryIds...> [--task <id>] [--json]\` — show these artifacts/folders (ids or prefixes, of other tasks) in the task (default: your task).
  - Read and write a linked artifact by its id as usual (\`read\`, \`write\`, \`versions …\`): it is the owning task's artifact
- \`slay tasks artifacts unlink <entryIds...> [--task <id>] [--json]\` — stop showing them (the entries stay in their own task).
- \`list <taskId>\` prints a Linked section after the task's own; \`--json\` carries it as \`linked: { links, artifacts, folders }\`

## Versions

Every artifact has immutable, content-addressed version history. Writes via \`write\`/\`append\`/\`create\` or the app UI create new versions automatically. Versions can be referenced by: integer (\`5\`), hash prefix (\`a1b2\`), name (\`milestone-1\`), relative (\`-1\`, \`-2\`), or \`HEAD~N\`.

- \`slay tasks artifacts versions list <artifactId> [--limit <n>] [--offset <n>] [--json]\` — list version history, newest first.
  - Default limit: 50

- \`slay tasks artifacts versions read <artifactId> <version>\` — print content of a specific version to stdout.

- \`slay tasks artifacts versions diff <artifactId> <a> [b] [--no-color] [--json]\` — diff two versions.
  - \`b\` defaults to latest
  - Colorized output in TTY

- \`slay tasks artifacts versions current <artifactId> [--json]\` — print the current (HEAD) version.

- \`slay tasks artifacts versions set-current <artifactId> <version> [--json]\` — set the current (HEAD) version.
  - Flushes bytes to disk
  - Next UI save branches if the target is locked

- \`slay tasks artifacts versions create <artifactId> [--name <name>] [--json]\` — create a version from the working copy (no-op if content unchanged).

- \`slay tasks artifacts versions rename <artifactId> <version> [newName] [--clear] [--json]\` — set, change, or clear a version's name.
  - Use \`--clear\` or omit \`newName\` to clear
  - Named versions are protected from \`prune\`

- \`slay tasks artifacts versions prune <artifactId> [--keep-last <n>] [--no-keep-named] [--no-keep-current] [--dry-run] [--json]\` — remove old versions.
  - Named and current versions protected by default

## Download / Export

Download artifacts in various formats. Default type is \`raw\` (original file).

- \`slay tasks artifacts download <artifactId> [--type raw|pdf|png|html] [--output <path>] [--browser <path>] [--install-browser] [--json]\` — download a single artifact.
- \`slay tasks artifacts download --type zip [--task <id>] [--output <path>] [--json]\` — download all task artifacts as a ZIP archive (no artifactId needed).

**Available types by render mode:**
| Type | Available for |
|------|--------------|
| raw  | all files |
| pdf  | markdown, code, html, svg, mermaid |
| png  | svg, mermaid |
| html | markdown, code, mermaid |
| zip  | all (task-level) |

\`pdf\`, \`png\` and \`html\` are rendered on the machine running \`slay\` (from the hub's copy of the artifact). \`html\` needs nothing else. \`pdf\` and \`png\` use a local headless browser: \`--browser <path>\`, else an installed Chrome, Chromium, Edge or Brave, else Chromium from an earlier \`--install-browser\`. With none found the command exits 1; rerun with \`--install-browser\` (downloads headless Chromium, ~100 MB, once, into the user cache) or use \`--type html\`. \`--output\` defaults to the current directory with an auto-generated filename.

## Screenshots (HTML artifacts)

- \`slay tasks artifacts screenshot <artifactId> [--device <id>] [--screen <index|name>] [--landscape] [--width <px>] [--height <px>] [--scale <n>] [--full-page] [--theme light|dark] [--wait <ms>] [--output <path>] [--browser <path>] [--install-browser] [--json]\` — a PNG of an HTML artifact as the preview shows it on a device. Prints the file path.
  - \`--device\`: a preview device id (default \`laptop\`, 1440×900): \`desktop-1080p\`, \`desktop-1440p\`, \`compact-laptop\`, \`laptop\`, \`ipad-mini\`, \`ipad-pro\`, \`iphone-se\`, \`iphone-15-pro\`, \`iphone-15-pro-max\`, \`pixel-7\`, \`iphone-duo\`, \`galaxy-z-fold-5\`, \`surface-duo\`. Brings the device's size, pixel ratio, user agent and touch. \`--screen\` picks a foldable's screen
  - \`--width\` / \`--height\` (CSS px) and \`--scale\` (pixel ratio) override the device's
  - \`--full-page\`: the whole page, not just the viewport (the viewport keeps its size, so \`100vh\` is not stretched)
  - \`--theme\`: force \`prefers-color-scheme\`; without it the machine's appearance applies
  - \`--wait <ms>\`: extra settle time for animations or late rendering
  - \`<slay-artifact-controls>\` are hidden, as on the preview's screen
  - Rendered on the machine running \`slay\` by the same local headless browser as \`download --type pdf|png\` (\`--browser\` / \`--install-browser\` as there). The page is not served from the artifact's folder: a relative URL in it does not load
  - Read the PNG back (e.g. your image-reading tool) to check a design

## Piping examples

\`\`\`bash
echo "Meeting notes from standup" | slay tasks artifacts create "standup-notes.md"
cat report.csv | slay tasks artifacts write <artifactId>
curl -s https://example.com/data.json | slay tasks artifacts append <artifactId>
\`\`\`

## View artifacts

Views (the user's workspaces in the sidebar: Tasks board, Activity …) own artifacts too, shown in a view's Artifacts and Artifact panels. Use them for what belongs to no one task: an orchestrator's daily brief, a status page, a release checklist. A view is the user's own; name it by its id or its name (any case), or a unique prefix of either.

- \`slay views list [--json]\` — the user's views: id, name, how many artifacts each has.
- \`slay views artifacts list <view> [--json] [--tree]\` — a view's artifacts and folders.
- \`slay views artifacts create <title> --view <view> [--folder <id>] [--copy-from <path>] [--render-mode <mode>] [--json]\` — create one (content from stdin or \`--copy-from\`).
- \`slay views artifacts upload <sourcePath> --view <view> [--title <name>] [--json]\`
- \`slay views artifacts mkdir <name> --view <view> [--parent <id>] [--json]\`
- \`slay views artifacts search <query> --view <view> [...]\` — same options as for a task, scoped to the view.
- \`slay views artifacts download --type zip --view <view>\` — the view's artifacts as a ZIP.
- Every artifact-id command works on a view's artifacts exactly as on a task's: \`read\`, \`write\`, \`append\`, \`update\`, \`delete\`, \`path\`, \`mv\`, \`rmdir\`, \`mvdir\`, \`download\`, \`screenshot\`, \`versions …\` (as \`slay views artifacts <cmd>\` or \`slay tasks artifacts <cmd>\`).
- \`--task\` / \`$SLAYZONE_TASK_ID\` never apply to a view: name it with \`--view\`. \`--all-tasks\` searches tasks only. \`move-to-task\`, \`link\` and \`unlink\` are for tasks.
- Deleting a view in the app deletes its artifacts for good.

\`\`\`bash
# An orchestrator keeps a daily brief in the user's "Command center" view
id=$(slay views artifacts list "Command center" --json | jq -r '.artifacts[] | select(.title=="daily-brief.md") | .id')
if [ -z "$id" ]; then
  slay views artifacts create daily-brief.md --view "Command center" < brief.md
else
  slay views artifacts write "$id" < brief.md   # a new version each day
fi
\`\`\`
`
  },

  {
    slug: 'slay-automations',
    name: 'Slay Automations',
    description: 'Create and manage automations via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-automations
description: "Create and manage automations via the slay CLI"
---

Automations are project-scoped, event-driven actions. They fire shell commands in response to task events or on a cron schedule.

## Trigger types

| Type | Fires when | Extra flags |
|------|-----------|-------------|
| \`task_status_change\` | Task status changes | \`--trigger-from-status\`, \`--trigger-to-status\` (both optional, filter transitions) |
| \`task_created\` | New task created | — |
| \`task_archived\` | Task archived | — |
| \`task_tag_changed\` | Tags modified on a task | — |
| \`cron\` | On schedule | \`--cron <expression>\` (required) |
| \`manual\` | Only via \`slay automations run\` | — |

## Commands

- \`slay automations list --project <name|id> [--json]\` — list automations for a project.
  - Shows enabled state, trigger type, run count, and last run time

- \`slay automations view <id> [--json]\` — view full automation details including trigger config, conditions, and actions.

- \`slay automations create <name> --project <name|id> --trigger <type> [--action-command <cmd>] [--trigger-from-status <status>] [--trigger-to-status <status>] [--cron <expression>] [--description <text>] [--config <file>]\` — create an automation.
  - For simple automations, use \`--action-command\` to specify a shell command
  - For complex setups with multiple actions or conditions, use \`--config <file>\` with JSON \`{ trigger_config, conditions?, actions }\` — overrides all other flags

- \`slay automations update <id> [--name <n>] [--description <text>] [--enabled] [--disabled] [--trigger <type>] [--action-command <cmd>] [--trigger-from-status <s>] [--trigger-to-status <s>] [--cron <expr>]\` — update an automation.
  - At least one option required

- \`slay automations delete <id>\` — permanently delete an automation.

- \`slay automations toggle <id>\` — flip the enabled/disabled state.
  - You don't need to know the current state — it toggles automatically

- \`slay automations run <id>\` — manually trigger an automation.
  - Requires the SlayZone app to be running (uses the app's HTTP API)
  - Reports status and duration

- \`slay automations runs <id> [--limit <n>] [--json]\` — view execution history.
  - Shows status, duration, and any errors
  - Default limit: 10

## Config file example

\`\`\`json
{
  "trigger_config": { "type": "task_status_change", "params": { "toStatus": "done" } },
  "actions": [
    { "type": "run_command", "params": { "command": "echo 'Task completed!'" } }
  ]
}
\`\`\`
`
  },

  {
    slug: 'slay-projects',
    name: 'Slay Projects',
    description: 'Manage projects via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-projects
description: "Manage projects via the slay CLI"
---

Projects group tasks, tags, templates, and automations. Each project runs on one computer of its hub (where its agents run), and can optionally be linked to a directory on that computer.

Project names are resolved via case-insensitive substring matching — \`slay tasks list --project my\` matches "My Project". If multiple projects match, the CLI errors with all matching names to prevent ambiguity.

## Commands

- \`slay projects list [--json]\` — list all projects with task counts, computer and paths, on every hub the app is connected to (HUB column; \`hub_id\`/\`hub_label\` in \`--json\`). \`slay --hub <label> projects list\` lists one hub.

- \`slay projects create <name> [--path <path>] [--computer <name|id>] [--color <hex>] [--json]\` — create a project.
  - \`--path\` is optional — projects can exist without a directory
  - \`--computer\` picks the computer (name, id or id prefix; no match lists the hub's computers). Default: the hub picks
  - When the folder is on this machine (local hub, no \`--computer\`): relative paths are resolved from the current working directory; directory is created recursively if it doesn't exist
  - Otherwise \`--path\` must be absolute on that computer and is not created; the CLI warns if the computer doesn't have it
  - Color defaults to #3b82f6

- \`slay projects update <name|id> [--name <n>] [--color <hex>] [--path <path>] [--computer <name|id>] [--json]\` — update a project.
  - At least one option required
  - \`--computer\` moves the project to that computer; \`--path\` is then its folder there
  - Setting \`--path\` auto-creates the directory only when it is on this machine (same rule as create)

## Move and copy

- \`slay tasks move [id] --project <name|id> [--hub <hub>] [--no-subtasks] [--no-sessions] [--no-wait] [--json]\`
- \`slay tasks copy [id] --project <name|id> [--hub <hub>] [--title <title>] [--no-subtasks] [--no-wait] [--json]\`
- \`slay projects move <project> --hub <hub> [--no-sessions] [--no-wait] [--json]\`
- \`slay projects copy <project> [--hub <hub>] [--name <name>] [--no-wait] [--json]\`
- \`slay tasks moves [list] [--json]\` — task and project transfer journals.
- \`slay tasks moves pause|resume|cancel <id>\` — ask the app to control a transfer.

Destination \`--hub\` is an app-connected hub's ID or exact label. To choose a source hub, put the root option first: \`slay --hub <source> tasks copy … --hub <destination>\`.
Same-hub operations execute through REST. Cross-hub operations queue durably on the source; a running app connected to both hubs resolves the destination and drives the existing transfer engine. Commands wait for completion by default; \`--no-wait\` returns the journal ID. A queued command waits for an app to connect.
Copies assign new project/task/tab/artifact IDs, carry subtasks and files, remap internal blockers, and drop blockers outside the copied set. Chats start fresh; originals keep their sessions and remain writable. Integration-linked projects/tasks must be unlinked first. Existing Duplicate task behavior stays available in the UI.

## Default agent

The agent a new task starts with when none is chosen (task create, CLI, automations, imports, subtasks, Slack). One agent, or \`random\`: each new task gets one agent of a pool, picked when it is created and stored on the task (it never changes later). The pick reads the agents' usage limits (Claude, Codex, custom agents with usage set up): more often an agent with more of its limit left, never one at 95% of a limit; both can be changed. An agent with no known usage counts as average; all at their limit → the one with most left. A project may set its own; else the hub's applies.

- \`slay settings default-agent get [--project <name|id>] [--json]\` — show it (with \`--project\`: the value that applies there, and whether it is the project's own).
- \`slay settings default-agent set <agent|random> [--pool <id,id,…>] [--odds <limits|equal>] [--skip-at <percent|off>] [--project <name|id>] [--json]\` — set it. Agent ids: \`claude-code\`, \`claude-chat\`, \`codex\`, \`codex-chat\`, \`gemini\`, \`antigravity\`, \`antigravity-chat\`, … (unknown ids are refused). \`random\` needs \`--pool\` with at least one agent; \`--odds equal\` picks with the same odds for all, \`--skip-at\` sets the percent of a limit from which an agent is not picked (\`off\`: never skipped). Without \`--project\`: the hub's (needs a hub admin).
- \`slay settings default-agent reset --project <name|id>\` — drop the project's own value; it takes the hub's again.
`
  },

  {
    slug: 'slay-processes',
    name: 'Slay Processes',
    description: 'List and manage running processes via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-processes
description: "List and manage running processes via the slay CLI"
---

Processes are background tasks managed by the SlayZone app — distinct from PTY terminal sessions (see slay-pty). These include automation computers, background jobs, and other managed child processes.

All process commands require the SlayZone app to be running, as data comes from the app's HTTP API.

## Commands

- \`slay processes list [--json]\` — list all managed processes.
  - Shows ID, status, PID, label, and command (\`--json\` adds the rest)
  - \`orphaned\` = part of a run is still alive but not attached to the app (e.g. it outlived an app restart). \`stop\`, \`start\` or \`restart\` take it down.

- \`slay processes logs <id> [-n <lines>]\` — print the last N lines of a process's output buffer.
  - Default: 50 lines

- \`slay processes start <id> [--wait] [--settle <ms>] [--timeout <ms>] [--json]\` — start a stopped process with its stored command/cwd. Prints the new PID.
  - Exits 1 if it is already running (use \`restart\`) or not found.
  - \`--wait\`: wait until it has stayed running for \`--settle\` ms (default 2000); exits 1 with its last log lines if it exits first. \`--timeout\` default 30000.

- \`slay processes restart <id> [--wait] [--settle <ms>] [--timeout <ms>] [--json]\` — stop the process and its whole tree, then start it again under the same id. Same flags/output as \`start\`.

- \`slay processes stop <id>\` — stop a process and its whole tree (escalates to SIGKILL). It stays listed; \`start\` brings it back. Exits 1 if part of the tree survived.

- \`slay processes remove <id>\` — stop a process (whole tree) AND remove it from the list. Use \`stop\` to keep it.

Never relaunch a managed process yourself (nohup, &, disown): it would be invisible to SlayZone. Use \`restart\`.

- \`slay processes follow <id>\` — stream process output in real time.
  - For live processes: uses SSE (Server-Sent Events) and streams indefinitely until the process exits or the connection drops
  - For already-finished processes: dumps the full output as plain text and returns immediately
`
  },

  {
    slug: 'slay-pty',
    name: 'Slay PTY',
    description: 'Interact with PTY terminal sessions via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-pty
description: "Interact with PTY terminal sessions via the slay CLI"
---

PTY commands interact with terminal sessions managed by the SlayZone app — the actual terminal tabs you see in each task. Use these to read output, send input, and orchestrate AI coding agents programmatically.

All commands support ID prefix matching.

## Commands

- \`slay pty list [--json]\` — list active PTY sessions.
  - Shows session ID, task ID, agent, current state, and age

- \`slay pty buffer <id>\` — dump the full terminal buffer content to stdout.
  - Useful for reading what an AI agent has output without streaming

- \`slay pty follow <id> [--full]\` — stream PTY output in real time.
  - \`--full\` replays the existing buffer first before streaming new output
  - Streams until the session exits

- \`slay pty submit <id> [text] [--wait] [--no-wait] [--timeout <ms>]\` — **default for sending input.** High-level text submission with AI-mode awareness.
  - If no text argument is given, reads from stdin (pipe-friendly)
  - Appends a trailing newline to submit
  - For AI modes like \`claude-code\`, internal newlines are encoded as Kitty shift-enter sequences (\`\\x1b[13;2u\`) so multi-line text is submitted as a single input
  - **Wait behavior:** by default waits for the session to reach the \`idle\` state (= AI CLI ready for input) before sending. Automatic for AI agents. Use \`--no-wait\` to send immediately (default for the plain \`terminal\` agent)
  - Timeout defaults to 60 seconds

- \`slay pty type <id> <data>\` (alias: \`write\`) — send raw bytes to PTY stdin. **Use only when \`submit\` is wrong** — e.g. appending text mid-prompt without submitting, or sending exact byte sequences. No newline added, no encoding.

- Key helper subcommands (\`slay pty <key> <id>\`) — send a single control sequence:
  - \`arrow-up\`, \`arrow-down\`, \`arrow-left\`, \`arrow-right\` — cursor / history nav
  - \`tab\`, \`shift-tab\` — autocomplete; \`shift-tab\` cycles claude-code modes (plan/auto-accept/normal)
  - \`backspace\` — delete char
  - \`escape\` — ESC key (double-invoke to cancel a claude-code generation)
  - \`cancel\` — Ctrl+C interrupt

- \`slay pty wait <id> [--state <state>] [--timeout <ms>] [--json]\` — block until a session reaches a specific state.
  - Default state: \`idle\` (AI ready for input)
  - Default timeout: 60 seconds
  - Exit codes: 0 = reached state, 2 = timeout, 1 = session died

- \`slay pty respawn <task-id>\` — kill + remount a task's main PTY. Task must be open in the app. Task-id prefix supported.

- \`slay pty create <task-id> [--mode <m>] [--label <l>] [--no-wait] [--timeout <ms>]\` — create a new terminal tab (new group) for a task.
  - Auto-opens the task in the app (PTY only spawns when the renderer mounts the tab)
  - \`--mode\` defaults to \`terminal\` (plain shell). Use \`claude-code\`, \`codex\`, etc. for agent tabs
  - Waits for the PTY to appear in \`/api/pty\` by default (5s timeout). \`--no-wait\` returns immediately
  - Prints the new session id

- \`slay pty split <id> [--no-wait] [--timeout <ms>]\` — add a new pane to the same group as an existing tab/session.
  - \`<id>\` accepts a full session id (\`taskId:tabId\`) or just the tab id; prefix matching supported
  - New pane is always plain \`terminal\` mode
  - Wait behavior identical to \`create\`

- \`slay pty kill <id>\` — terminate a PTY session.

## Orchestration patterns

Tasks in **chat mode** (\`claude-chat\`, \`codex-chat\`, \`antigravity-chat\`) have no PTY: drive them with \`slay chat\`. To drive a task's main agent without caring which mode it runs in, use \`slay agent\` (see the \`slay-chat\` skill).

Submit a prompt to a Claude Code session and wait for completion:
\`\`\`bash
slay pty submit <id> "Fix the failing tests in src/auth.ts"
slay pty wait <id> --state idle --timeout 300000
slay pty buffer <id>  # read the result
\`\`\`

Pipe multi-line input:
\`\`\`bash
cat prompt.md | slay pty submit <id>
\`\`\`
`
  },

  {
    slug: 'slay-chat',
    name: 'Slay Chat',
    description: 'Drive chat-mode agents (and any task main agent) via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-chat
description: "Drive chat-mode agents (and any task main agent) via the slay CLI"
---

A task in **chat mode** (\`claude-chat\`, \`codex-chat\`, \`antigravity-chat\`) runs its agent as a chat, not a terminal — it has no PTY, so \`slay pty\` cannot see it. \`slay chat\` drives it the way the chat panel does. \`slay agent\` drives a task's main agent whatever it runs in (chat or terminal) — the one to use when orchestrating subtasks.

Every command targets \`--task <id>\` (id or prefix; default \`$SLAYZONE_TASK_ID\`). \`slay chat\` also takes \`--tab <id>\` for another chat tab of the task (default: its main tab).

## Exit codes (\`wait\`, \`send --wait\`)

- \`0\` — settled (turn done, nothing queued) / the message was answered
- \`3\` — the agent is **waiting on a prompt** (permission, question, plan): see \`slay chat prompts\`
- \`2\` — timeout
- \`1\` — error, or the agent is not running

An agent may not \`wait\` on its own chat turn (it would never settle) — the CLI refuses it.

## slay chat

- \`slay chat status [--json]\` — state, open turn, pending prompts, queue, model, permission mode
- \`slay chat send [text] [--deliver queue|steer] [--wait] [--timeout <ms>] [--json]\` — send a message; reads stdin without text. \`--deliver queue\` waits for the running turn (like the composer); \`--deliver steer\` takes it into the running turn now. Required while a turn is running (else exit 1, nothing sent); optional when idle. Starts the agent if it is not running. Prints the message id; \`--wait\` waits until the agent answered it (or stops on a prompt). Default timeout 10 min
- \`slay chat wait [--until idle|prompt] [--timeout <ms>] [--json]\` — wait until the turn settles (or, \`--until prompt\`, only until the agent asks)
- \`slay chat read [--last <n>] [--since <row>] [-v] [--json]\` — the conversation as text, as the panel shows it (rewound rows left out). \`-v\` adds thinking and tool results. \`--json\` rows carry \`row\` (for \`--since\`) and, for user messages, \`messageId\` (for fork / rewind)
- \`slay chat follow [--since <row>] [-v] [--json]\` — stream rows, prompts and state changes as they happen (\`--since -1\` replays everything first)
- \`slay chat prompts [--json]\` — what the agent waits on: each prompt's id, kind (\`permission\`, \`plan\`, \`question\`, \`codex-question\`), its option ids / questions
- Answering (prompt id prefix ok):
  - \`slay chat allow <requestId>\` — the card's Yes (a plan: approve)
  - \`slay chat always <requestId>\` — allow and don't ask again (the rule / directory row)
  - \`slay chat deny <requestId> [-m <text>]\` — No (the turn stops); with \`-m\`: reject and tell the agent what to do instead (the turn goes on)
  - \`slay chat respond <requestId> <optionId> [-m <text>]\` — any row by its id from \`prompts\`
  - \`slay chat answer <requestId> [answers...] [-a "<key>=<value>"] [--decline]\` — a question: one positional answer per question in order, or \`-a\` keyed by question text, header or number (repeat a key for several values). A value is an option label, an option number, or your own text
- \`slay chat interrupt\` — stop the running turn (session and queue stay)
- \`slay chat stop\` — the panel's Stop: clear the queue, stop the turn, pop an unanswered last message back
- \`slay chat restart\` / \`kill\` — restart / kill the agent process (the conversation stays)
- \`slay chat reset\` — a fresh conversation in this tab (history and queue cleared)
- \`slay chat queue\` / \`queue rm <id>\` / \`queue steer <id>\` / \`queue clear\` — queued messages
- \`slay chat set [--permission-mode <m>] [--model <m>] [--effort <e>]\` — session settings
- \`slay chat fork <messageId>\` — a new conversation up to that message's turn
- \`slay chat rewind <messageId> [--before] [--files | --files-only] [--preview]\` — rewind the conversation (and/or files)
- \`slay chat handoff\` — continue the main chat in the terminal (claude-chat → claude-code), resuming the conversation

## slay agent (chat or terminal)

- \`slay agent status [--json]\` — kind (\`chat\` | \`pty\`), mode, state, pending prompts
- \`slay agent start [--json]\` — start (wake) the agent without sending a message; no-op if already running
- \`slay agent send [text] [--deliver queue|steer] [--wait] [--timeout <ms>]\` — chat: as \`slay chat send\` (\`--deliver\` required mid-turn); terminal: submitted. Starts the agent if needed
- \`slay agent wait [--timeout <ms>]\` — same exit codes as \`slay chat wait\`
- \`slay agent wait --controlled [--since <iso>] [--timeout <ms>] [--json]\` — an orchestrator's wait: until the first task this task controls ends its turn (0), fails or exits (1) or waits on a prompt (3); prints each such task and \`--since <iso>\` to pass to the next wait (a turn that ends in between is still found). Exit 2 on timeout
- \`slay agent read [--last <n>] [-v]\` — chat transcript, or the terminal buffer
- \`slay agent interrupt\` — chat: interrupt; terminal: Ctrl-C

## Orchestration patterns

Hand a subtask its work and collect the result, whatever mode it runs in:
\`\`\`bash
slay agent send --task <id> "Fix the failing tests in src/auth.ts" --wait --timeout 1800000
case $? in
  0) slay agent read --task <id> --last 5 ;;
  3) slay chat prompts --task <id> ;;   # it needs an answer
  *) echo "failed or timed out" ;;
esac
\`\`\`

Answer what a chat agent asks:
\`\`\`bash
slay chat prompts --task <id>
slay chat allow <requestId> --task <id>
slay chat answer <requestId> "Postgres" --task <id>
\`\`\`
`
  },

  {
    slug: 'slay-report',
    name: 'Slay Report',
    description: 'Post an optional progress note on your task via the slay CLI',
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-report
description: "Post an optional progress note on your task via the slay CLI"
---

\`slay report note\` posts a progress line on your task (\`--task <id>\`, default \`$SLAYZONE_TASK_ID\`). It is **optional and never required**: when your turn ends, SlayZone shows the first line of your last message as the task's status, so end a turn with a clear first line and do not report on top of it.

Use a note only during a long turn, when someone following the task would otherwise see nothing for a while:

\`\`\`bash
slay report note "Root cause found: upload resolves the local scope"
slay report list                    # the task's reports, oldest first
slay report list --type note --json
\`\`\`

One line, written for someone who has not read the conversation.

## Instead of the old report types

| Old | Now |
|---|---|
| \`slay report done\` | \`slay tasks update --status review\` (or the project's review status) |
| \`slay report blocked\` on CI or another task | Another task: \`slay tasks blockers --add <task> [--until <state>]\`; CI or a time: \`slay tasks snooze --until <time>\` (see slay-tasks) |
| \`slay report ask\` | Ask in your own session (chat or terminal); the user, or your orchestrator, answers you there |
| \`slay report answer\` / \`forward\` | An orchestrator answers a task's agent with \`slay agent send --task <id> "…"\` (see slay-orchestrate) |
| \`slay report todo\` | Use your own todo tool; SlayZone mirrors it |
| \`slay report wait --controlled\` | \`slay agent wait --controlled\` (see slay-chat) |

## Naming tasks and more in chat

When you mention a task in a message, write it as \`task:<id>\` — the 8-character id \`slay\` prints is enough (\`task:1a2b3c4d\`). SlayZone shows it as a chip with the task's title and state (hover: its project, status, latest report, subtasks), and a click opens the task. A task link (\`slayzone://task/<id>\`) works too. Write it in plain text, not in backticks: code is shown as written. The chip already shows the title: don't repeat it next to the chip.

Other things you can name the same way (chats, task descriptions, artifacts and terminals show them as chips or links):

- \`artifact:<id>\` — an artifact (a click opens it in its task)
- \`project:<id>\`, \`tag:<id>\`, \`view:<id>\` — a project's board, a tag (filters its board), a view
- \`automation:<id>\` — an automation (a click opens its editor)
- \`process:<id>\` — a process from \`slay processes list\`
- \`panel:<name>\` — one of your task's panels: \`git\`, \`agent\`, \`browser\`, \`editor\`, \`artifacts\`, \`processes\`, \`settings\`, or a web panel's name
- \`pr:<number>\` — a pull request of your task's repo; a GitHub PR URL works too
- \`commit:<sha>\` — a commit (a click shows its diff in your task's git panel); a GitHub commit URL works too

\`\`\`text
Split into task:1a2b3c4d, task:5e6f7a8b and task:9c0d1e2f. task:5e6f7a8b waits on your answer.
The spec is artifact:7c8d9e0f; the fix is commit:4f5e6d7 in pr:1234 (see panel:git).
\`\`\`
`
  },

  {
    slug: 'slay-panels',
    name: 'Slay Panels',
    description: "Manage web panels and a task's panel layout via the slay CLI",
    category: 'cli',
    author: 'SlayZone',

    content: `---
name: slay-panels
description: "Manage web panels and a task's panel layout via the slay CLI"
---

Web panels are custom browser views available in the task detail sidebar, alongside the built-in browser tab. Use them for dashboards, documentation, design tools, or any web app you want quick access to from every task.

SlayZone ships with predefined panels for Figma, Notion, GitHub, Excalidraw, and Monosketch. Deleting a predefined panel prevents it from being re-added automatically.

## Commands

- \`slay panels list [--json]\` — list all web panels with their ID, name, URL, keyboard shortcut, and enabled state.

- \`slay panels create <name> <url> [-s <letter>] [--block-handoff] [--protocol <protocol>]\` — create a custom web panel.
  - \`-s\` assigns a single-letter keyboard shortcut (some letters reserved: t, b, e, g, s)
  - \`--block-handoff\` prevents desktop app protocol URLs (e.g. \`figma://\`) from opening the native app — keeps navigation inside the panel
  - \`--protocol\` specifies which desktop protocol to block (inferred from URL hostname if omitted; requires \`--block-handoff\`)

- \`slay panels delete <id-or-name>\` — delete a web panel by ID or name (case-insensitive name match).

- \`slay panels enable <id-or-name>\` — show the panel in task view.
  - Panels are enabled by default when created

- \`slay panels disable <id-or-name>\` — hide the panel from task view without deleting it.
  - The panel config is preserved

## Task layout

A task's panels are tabs in groups, groups stacked in columns. \`slay panels layout\` shows and changes the layout of a task (default: the current task, \`$SLAYZONE_TASK_ID\`; \`-t <id>\` for another). Changes show up in the open task view at once; a change you make from a task terminal offers the user **Undo**. If the user turned off "Agent may change the layout" (Manage layouts), every change fails with \`layout_locked\` — don't retry, tell the user.

- \`slay panels layout show [--json]\` — columns, groups and panels with their **panel ids** (\`terminal\` = the main agent, \`browser\`, \`editor\`, \`diff\`, \`settings\`, \`browser:1a2b3c4d\` …), which are hidden, and the layouts \`apply\` takes.

- \`slay panels layout apply <layout>\` — switch to a layout by id or name (\`classic\`, \`focus\`, \`pair\`, \`review\`, the user's own …). Panels with live state (agent sessions, open pages, open files) that the layout has no place for become tabs of its last group, never lost.
  - \`apply <file.json>\` / \`apply -\` (stdin) applies a whole layout; edited \`show --json\` output works.

- \`slay panels layout open <kind> [--settings <json>] [--placement <where>] [--name <name>]\` — open a panel. Kinds: \`agent\`, \`terminal\`, \`browser\`, \`web\`, \`editor\`, \`artifacts\`, \`artifact\`, \`git\`, \`processes\`, \`settings\`, \`description\`, \`subtasks\`, \`details\`.
  - \`--settings\`: \`{"url":"https://…"}\` for a web page, \`{"artifactId":"…"}\` for an artifact, \`{"provider":"codex"}\` for an agent panel
  - \`open artifact\` adds a separate panel for one artifact. Only when the user asks for its own panel; to show an artifact, use \`slay tasks artifacts open <artifactId>\`
  - \`--placement\`: \`column[:<index>]\` (default: a new column at the end), \`tab:<group-or-panel>[:<index>]\` (a tab next to a panel), \`split:<group-or-panel>:<left|right|before|after>\`
  - An agent or terminal panel starts its own terminal. A one-per-task kind (\`settings\`, \`description\`, \`subtasks\`, \`details\`) or an artifact already in a panel is shown instead of opened twice. On the Classic layout, a kind whose panel is hidden is shown rather than opened again; once it is visible, \`open\` adds another.

- \`slay panels layout hide <panel-id>\` — hide a panel in place (its whole group when it is the group's last shown tab). Open it again with \`open <kind>\` or the task view's toggles.

- \`slay panels layout close <panel-id>\` — close a panel: it leaves the layout. Closing \`terminal\` (the main agent's panel) keeps its session running; \`open agent\` shows it again.
`
  },

  // ── Workflow ──────────────────────────────────────────────────

  {
    slug: 'slay-auto-title',
    name: 'Slay Auto Title',
    description: 'Automatically title tasks based on conversation context',
    category: 'workflow',
    author: 'SlayZone',

    content: `---
name: slay-auto-title
description: "Automatically title tasks based on conversation context"
---

Once you have enough context to understand what the task is about, update its title to reflect the actual work being done. Always update — even if the task already has a title.

## Rules

- Prepend a unique emoji to the title that captures the task's essence (e.g. 🐛 for bug fix, ✨ for feature, 🔧 for refactor, 📝 for docs). Pick an emoji distinct from other recent tasks so the title stands out at a glance.
- Derive a short, action-oriented title from the conversation (under 60 characters, including emoji)
- Good titles start with a verb after the emoji: "🐛 Fix …", "✨ Add …", "🔧 Refactor …", "🔍 Investigate …"
- Update regardless of whether the task already has a title — overwrite freely
- Update again if the scope shifts significantly during the conversation
- Use: \`slay tasks update --permanent --title "<emoji> <title>"\`
`
  },

  // ── Workflows ─────────────────────────────────────────────────

  {
    slug: 'slay-orchestrate',
    name: 'Slay Orchestrate',
    description:
      'Supervise several slay tasks run by their own agents: dispatch, vet plans, answer or pass on questions, verify. Use only when the user asks to orchestrate or supervise tasks',
    category: 'workflow',
    author: 'SlayZone',

    content: `---
name: slay-orchestrate
description: "Supervise several slay tasks run by their own agents: dispatch, vet plans, answer or pass on questions, verify. Use only when the user asks to orchestrate or supervise tasks"
depends_on:
  - slay-tasks
  - slay-chat
  - slay-artifacts
---

You run the set from your own task (the orchestrator): each task gets its own agent, you vet plans, answer what you can, pass the rest to the user, verify results and move tasks on. You talk to the agents and hear from them through \`slay agent\` (see slay-chat).

**Never commit, never open PRs, never mark your own task done.** The user does that.

## 1. Resolve the set

1. Turn the user's selector (ids, tag, project, a description like "all refactor tasks in backlog") into task ids: \`slay tasks list --json\`, \`slay tasks search\`, \`slay tasks subtasks <parent>\`. New work: create it with \`slay tasks subtask-add\` under your task.
2. Nothing matches: say so and stop. Never widen the scope.
3. List the tasks (id + title) back to the user, then go on without waiting.

## 2. Take control

Subtasks you create of your own task are already controlled by you. For every other task:

\`\`\`bash
slay tasks update <id> --controlled-by $SLAYZONE_TASK_ID
\`\`\`

\`slay agent wait --controlled\` then hears from all of them.

## 3. Keep a status page

One markdown artifact on your task, \`orchestration.md\`: a table with one row per task (task, state, last event, open question). Rewrite it on every change (\`slay tasks artifacts write <id>\`), so it is always the current picture, not a log. If the user names one of their views, keep it there instead (\`slay views artifacts create … --view <view>\`, then \`write\`).

## 4. Dispatch

Parallel by default; serial if the user asks or tasks depend on each other. Per task:

\`\`\`bash
slay agent send --task <id> "Read your task with \\\`slay tasks view\\\`. Plan first and wait for approval before editing. Pick the most sustainable long-term solution; keep every requested behavior. When you need a decision, ask it in this session and stop: I answer here."
\`\`\`

\`agent send\` starts the agent if needed and works for chat and terminal agents alike.

## 5. Supervise

Loop until every task is done or waiting on the user:

\`\`\`bash
slay agent wait --controlled --since "$since" --timeout 600000   # prints each task that settled + the next --since
\`\`\`

It returns as soon as a task you control ends its turn, fails, exits, or waits on a prompt (exit 0 turn ended, 3 prompt, 1 failed or exited, 2 timeout), and prints \`--since <iso>\`: pass it to the next wait so a turn that ends meanwhile is not missed. A task still waiting on a prompt is reported on every wait until it is answered. Exit 2: check each task with \`slay agent status --task <id>\`.

| What you see | Do |
|---|---|
| Turn ended | Read what it said: \`slay agent read --task <id> --last 20\`. A question: answer it if the task, the code or the user's earlier answers settle it (\`slay agent send --task <id> "…"\`); otherwise ask the user in your own session and pass the answer on. Never guess on the user's behalf. Finished: verify (below), then \`slay tasks update <id> --status review\` (or the project's review status). |
| Plan waiting (\`slay agent status\`: prompt kind \`plan\`) | Review it against the bar below. Chat agent: \`slay chat allow <requestId> --task <id>\`, or \`slay chat deny <requestId> -m "<specific feedback>" --task <id>\` and review again. Terminal agent: read it with \`slay agent read --task <id>\` and answer the menu with \`slay pty submit\`. |
| Other prompt (permission, question) | Chat: \`slay chat prompts\` then \`allow\` / \`answer\`. Edits inside an approved plan: allow. Anything outside the plan or destructive: ask the user in your own session first. |
| Waiting on CI or another task | Block it on that task (\`slay tasks blockers <id> --add <task> [--until <state>]\`) or snooze it until a time (\`slay tasks snooze <id> --until <time>\`), then \`slay agent send\` it on when it is unblocked or wakes. |
| Failed or exited | \`slay agent read --task <id> --last 20\`; restart it with \`slay agent send\`, or tell the user what you saw. |
| No progress for a long time, or the same output again and again | \`slay agent read --task <id> --last 20\`; nudge with \`slay agent send\`, or tell the user what you saw. |

## 6. Plan bar

Send the plan back with specific feedback ("reuse X instead of inlining", "keep the Y callback the task requires") if it:

- takes a quick hack where a sustainable fix fits in scope,
- drops, hides or defers requested behavior,
- adds features or abstractions nobody asked for,
- skips verification (tests, typecheck, build) the change needs,
- assumes things about the code without reading it.

## 7. Verify before review

Read the changed files yourself; run the tests, typecheck or build the change calls for. Not right: send the agent what is wrong (\`slay agent send\`) and keep supervising.

## 8. Finish

When every task is in review or waiting on the user: update the status page and tell the user in a few lines: done / waiting / failed counts, the questions still open for them, and the status page as \`task:<id>\` chips per task.
`
  }
]

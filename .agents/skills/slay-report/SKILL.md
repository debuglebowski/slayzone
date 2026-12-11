---
name: slay-report
description: "Post an optional progress note on your task via the slay CLI"
---

`slay report note` posts a progress line on your task (`--task <id>`, default `$SLAYZONE_TASK_ID`). It is **optional and never required**: when your turn ends, SlayZone shows the first line of your last message as the task's status, so end a turn with a clear first line and do not report on top of it.

Use a note only during a long turn, when someone following the task would otherwise see nothing for a while:

```bash
slay report note "Root cause found: upload resolves the local scope"
slay report list                    # the task's reports, oldest first
slay report list --type note --json
```

One line, written for someone who has not read the conversation.

## Instead of the old report types

| Old | Now |
|---|---|
| `slay report done` | `slay tasks update --status review` (or the project's review status) |
| `slay report blocked` on CI or another task | Another task: `slay tasks blockers --add <task> [--until <state>]`; CI or a time: `slay tasks snooze --until <time>` (see slay-tasks) |
| `slay report ask` | Ask in your own session (chat or terminal); the user, or your orchestrator, answers you there |
| `slay report answer` / `forward` | An orchestrator answers a task's agent with `slay agent send --task <id> "…"` (see slay-orchestrate) |
| `slay report todo` | Use your own todo tool; SlayZone mirrors it |
| `slay report wait --controlled` | `slay agent wait --controlled` (see slay-chat) |

## Naming tasks and more in chat

When you mention a task in a message, write it as `task:<id>` — the 8-character id `slay` prints is enough (`task:1a2b3c4d`). SlayZone shows it as a chip with the task's title and state (hover: its project, status, latest report, subtasks), and a click opens the task. A task link (`slayzone://task/<id>`) works too. Write it in plain text, not in backticks: code is shown as written. The chip already shows the title: don't repeat it next to the chip.

Other things you can name the same way (chats, task descriptions, artifacts and terminals show them as chips or links):

- `artifact:<id>` — an artifact (a click opens it in its task)
- `project:<id>`, `tag:<id>`, `view:<id>` — a project's board, a tag (filters its board), a view
- `automation:<id>` — an automation (a click opens its editor)
- `process:<id>` — a process from `slay processes list`
- `panel:<name>` — one of your task's panels: `git`, `agent`, `browser`, `editor`, `artifacts`, `processes`, `settings`, or a web panel's name
- `pr:<number>` — a pull request of your task's repo; a GitHub PR URL works too
- `commit:<sha>` — a commit (a click shows its diff in your task's git panel); a GitHub commit URL works too

```text
Split into task:1a2b3c4d, task:5e6f7a8b and task:9c0d1e2f. task:5e6f7a8b waits on your answer.
The spec is artifact:7c8d9e0f; the fix is commit:4f5e6d7 in pr:1234 (see panel:git).
```

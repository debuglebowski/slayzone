---
name: slay-report
description: "Report status (note, done, blocked), questions and todos to SlayZone via the slay CLI"
---

`slay report` tells SlayZone what you are doing. Every report is stored on your task (`--task <id>`, default `$SLAYZONE_TASK_ID`). It is how the user follows your work: they read your reports in their views (Inbox, Tasks, Activity), often without opening your task. Your newest status report is the task's headline, open questions fill the Inbox, todos show your progress. Report often and briefly.

## End every turn with a report

Before you end a turn, report where it left off — exactly one of:

| Report | When |
|---|---|
| `slay report done "<what is ready to review>"` | You finished what was asked. |
| `slay report note "<where you are>"` | Progress; you are not finished. |
| `slay report blocked "<on what>"` | Stopped until someone steps in: missing access, a broken environment, or CI / another task to come back to. Once your turn ends you are idle and nothing wakes you, so say what to come back for. |
| `slay report ask "<question>"` | You need the user's decision (see Questions). |

One line, written for someone who has not read the conversation. Your reply in the chat stays as it is; the report is what the views show.

## Status

```bash
slay report note "Root cause found: upload resolves the local scope"
slay report done "Upload uses the task's scope; tests added"
slay report blocked "No access to the staging hub"
```

## Questions

Ask instead of waiting silently. Keep the question short (it is shown in lists); put background in `--context`. Options have a title and an optional description. `--artifact` names one of your task's artifacts to show next to the question (repeatable).

```bash
slay report ask "Re-record the snapshots, or pin SDK 26.1?"   --context "The SDK bump changed text rendering; 3 snapshot tests fail."   --option "Re-record|Accept the new rendering as the baseline."   --option "Pin 26.1|Stay on the old SDK until after the demo."   --artifact snapshot-diff.png
```

It prints the ask id and returns at once. The answer arrives in your session as a message: `Answer to your question “…” (ask 1a2b3c4d): …`. To block instead: `--wait <seconds>` prints the answer (exit 2 on timeout; the ask stays open).

## Todos

Your own work list, in any shape. The last state per `--id` wins (`open | doing | done`).

```bash
slay report todo "Snapshot tests" --id snap --state doing
slay report todo --id snap --state done
```

## Answering and forwarding

Anyone may answer an ask — the user or another agent. The first answer wins; later ones are refused. An orchestrator that cannot decide passes the ask on to the user with `forward`.

```bash
slay report answer "Re-record" --ask <ask-id> --task <task-id>
slay report forward --ask <ask-id> --task <task-id>
```

## Reading

```bash
slay report list                 # every report, oldest first
slay report list --open          # open questions only
slay report list --type note --json
```

Any other type is stored as-is (`slay report milestone "v1 shipped"`). `--json '{…}'` sends a whole report.

## Orchestrating

A task can be **controlled by** another task — its orchestrator. Subtasks an agent creates of its own task (`slay tasks subtask-add`) are controlled by it automatically (`--no-control` opts out). To take over any task:

```bash
slay tasks update <task-id> --controlled-by $SLAYZONE_TASK_ID
slay tasks update <task-id> --no-controlled-by          # questions go to the user again
```

Wait for the tasks you control instead of polling: it blocks until one reports something, prints it, then the `--since` to pass next time (exit 2 on timeout).

```bash
slay report wait --controlled --since <iso> --timeout 600
```

Answer what you safely can (`slay report answer … --ask <id> --task <task-id>`); `forward` the rest to the user. The user may also hand you a question from another task: answer it the same way, or forward it back.

## Naming tasks and more in chat

When you mention a task in a message, write it as `task:<id>` — the 8-character id `slay` prints is enough (`task:1a2b3c4d`). SlayZone shows it as a chip with the task's title and state (hover: its project, status, latest report, subtasks), and a click opens the task. A task link (`slayzone://task/<id>`) works too. Write it in plain text, not in backticks: code is shown as written. The chip already shows the title: don't repeat it next to the chip.

Other things you can name the same way (the user, the Inbox, task descriptions, artifacts and terminals show them as chips or links):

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

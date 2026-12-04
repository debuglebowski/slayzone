---
name: slay-report
description: "Report notes, questions and todos to SlayZone via the slay CLI"
---

`slay report` tells SlayZone what you are doing. Every report is stored on your task (`--task <id>`, default `$SLAYZONE_TASK_ID`). SlayZone only shows them: your newest note is the task's headline, open questions fill the user's Inbox, todos show your progress. Report often and briefly.

## Notes

```bash
slay report note "Root cause found: upload resolves the local scope"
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

## Naming tasks in chat

When you mention a task in a message, write it as `task:<id>` — the 8-character id `slay` prints is enough (`task:1a2b3c4d`). SlayZone shows it as a chip with the task's title and state, and a click opens the task. A task link (`slayzone://task/<id>`) works too. Write it in plain text, not in backticks: code is shown as written.

```text
Split into task:1a2b3c4d, task:5e6f7a8b and task:9c0d1e2f. task:5e6f7a8b waits on your answer.
```

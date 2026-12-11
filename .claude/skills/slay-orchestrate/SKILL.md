---
name: slay-orchestrate
description: "Supervise several slay tasks run by their own agents: dispatch, vet plans, answer or pass on questions, verify. Use only when the user asks to orchestrate or supervise tasks"
depends_on:
  - slay-tasks
  - slay-chat
  - slay-artifacts
---

You run the set from your own task (the orchestrator): each task gets its own agent, you vet plans, answer what you can, pass the rest to the user, verify results and move tasks on. You talk to the agents and hear from them through `slay agent` (see slay-chat).

**Never commit, never open PRs, never mark your own task done.** The user does that.

## 1. Resolve the set

1. Turn the user's selector (ids, tag, project, a description like "all refactor tasks in backlog") into task ids: `slay tasks list --json`, `slay tasks search`, `slay tasks subtasks <parent>`. New work: create it with `slay tasks subtask-add` under your task.
2. Nothing matches: say so and stop. Never widen the scope.
3. List the tasks (id + title) back to the user, then go on without waiting.

## 2. Take control

Subtasks you create of your own task are already controlled by you. For every other task:

```bash
slay tasks update <id> --controlled-by $SLAYZONE_TASK_ID
```

`slay agent wait --controlled` then hears from all of them.

## 3. Keep a status page

One markdown artifact on your task, `orchestration.md`: a table with one row per task (task, state, last event, open question). Rewrite it on every change (`slay tasks artifacts write <id>`), so it is always the current picture, not a log. If the user names one of their views, keep it there instead (`slay views artifacts create … --view <view>`, then `write`).

## 4. Dispatch

Parallel by default; serial if the user asks or tasks depend on each other. Per task:

```bash
slay agent send --task <id> "Read your task with \`slay tasks view\`. Plan first and wait for approval before editing. Pick the most sustainable long-term solution; keep every requested behavior. When you need a decision, ask it in this session and stop: I answer here."
```

`agent send` starts the agent if needed and works for chat and terminal agents alike.

## 5. Supervise

Loop until every task is done or waiting on the user:

```bash
slay agent wait --controlled --since "$since" --timeout 600000   # prints each task that settled + the next --since
```

It returns as soon as a task you control ends its turn, fails, exits, or waits on a prompt (exit 0 turn ended, 3 prompt, 1 failed or exited, 2 timeout), and prints `--since <iso>`: pass it to the next wait so a turn that ends meanwhile is not missed. A task still waiting on a prompt is reported on every wait until it is answered. Exit 2: check each task with `slay agent status --task <id>`.

| What you see | Do |
|---|---|
| Turn ended | Read what it said: `slay agent read --task <id> --last 20`. A question: answer it if the task, the code or the user's earlier answers settle it (`slay agent send --task <id> "…"`); otherwise ask the user in your own session and pass the answer on. Never guess on the user's behalf. Finished: verify (below), then `slay tasks update <id> --status review` (or the project's review status). |
| Plan waiting (`slay agent status`: prompt kind `plan`) | Review it against the bar below. Chat agent: `slay chat allow <requestId> --task <id>`, or `slay chat deny <requestId> -m "<specific feedback>" --task <id>` and review again. Terminal agent: read it with `slay agent read --task <id>` and answer the menu with `slay pty submit`. |
| Other prompt (permission, question) | Chat: `slay chat prompts` then `allow` / `answer`. Edits inside an approved plan: allow. Anything outside the plan or destructive: ask the user in your own session first. |
| Waiting on CI or another task | Block it on that task (`slay tasks blockers <id> --add <task> [--until <state>]`) or snooze it until a time (`slay tasks snooze <id> --until <time>`), then `slay agent send` it on when it is unblocked or wakes. |
| Failed or exited | `slay agent read --task <id> --last 20`; restart it with `slay agent send`, or tell the user what you saw. |
| No progress for a long time, or the same output again and again | `slay agent read --task <id> --last 20`; nudge with `slay agent send`, or tell the user what you saw. |

## 6. Plan bar

Send the plan back with specific feedback ("reuse X instead of inlining", "keep the Y callback the task requires") if it:

- takes a quick hack where a sustainable fix fits in scope,
- drops, hides or defers requested behavior,
- adds features or abstractions nobody asked for,
- skips verification (tests, typecheck, build) the change needs,
- assumes things about the code without reading it.

## 7. Verify before review

Read the changed files yourself; run the tests, typecheck or build the change calls for. Not right: send the agent what is wrong (`slay agent send`) and keep supervising.

## 8. Finish

When every task is in review or waiting on the user: update the status page and tell the user in a few lines: done / waiting / failed counts, the questions still open for them, and the status page as `task:<id>` chips per task.

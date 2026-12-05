---
name: slay-orchestrate
description: "Supervise several slay tasks run by their own agents: dispatch, vet plans, answer or forward questions, verify. Use only when the user asks to orchestrate or supervise tasks"
depends_on:
  - slay-tasks
  - slay-chat
  - slay-report
  - slay-artifacts
---

You run the set from your own task (the orchestrator): each task gets its own agent, you vet plans, answer what you can, pass the rest to the user, verify results and mark tasks done. You talk to the agents through `slay agent` and hear from them through `slay report` (see slay-report, slay-chat).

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

Their questions now come to you first (the user still sees them in the Inbox, "with" you), and `slay report wait --controlled` hears from all of them.

## 3. Keep a status page

One markdown artifact on your task, `orchestration.md`: a table with one row per task (task, state, last event, open question). Rewrite it on every change (`slay tasks artifacts write <id>`), so it is always the current picture, not a log. If the user names one of their views, keep it there instead (`slay views artifacts create … --view <view>`, then `write`): it then sits beside their Inbox.

Post your own progress too: `slay report note "3/5 done, 1 waiting on you"` (your headline) and a `slay report todo` per task.

## 4. Dispatch

Parallel by default; serial if the user asks or tasks depend on each other. Per task:

```bash
slay agent send --task <id> "Read your task with \`slay tasks view\`. Plan first and wait for approval before editing. Pick the most sustainable long-term solution; keep every requested behavior. Report as you go (slay-report skill): \`slay report todo\` for your steps, and end every turn with \`slay report done|note|blocked\` or \`slay report ask\` when you need a decision (never wait silently)."
```

`agent send` starts the agent if needed and works for chat and terminal agents alike.

## 5. Supervise

Loop until every task is done or waiting on the user:

```bash
slay report wait --controlled --since "$since" --timeout 600 --json   # prints reports + the next --since
```

Exit 2 (nothing reported): check each task with `slay agent status --task <id>`; an agent waiting on a prompt reports nothing.

| What you see | Do |
|---|---|
| `ask` report | Answer it if the task, the code or the user's earlier answers settle it: `slay report answer "…" --ask <id> --task <task>`. Otherwise `slay report forward --ask <id> --task <task>` (the user answers in the Inbox; the answer goes straight to the agent). Never guess on the user's behalf. |
| Plan waiting (`slay agent status`: prompt kind `plan`) | Review it against the bar below. Chat agent: `slay chat allow <requestId> --task <id>`, or `slay chat deny <requestId> -m "<specific feedback>" --task <id>` and review again. Terminal agent: read it with `slay agent read --task <id>` and answer the menu with `slay pty submit`. |
| Other prompt (permission, question) | Chat: `slay chat prompts` then `allow` / `answer`. Edits inside an approved plan: allow. Anything outside the plan or destructive: forward the decision to the user (`slay report ask` on your own task). |
| `note` / `todo` | Update the status page. |
| `blocked` | Unblock it if you can (`slay agent send`, e.g. once its CI or the task it waits on is done); otherwise `slay report ask` the user on your own task with what it needs. |
| No progress for a long time, or the same output again and again | `slay agent read --task <id> --last 20`; nudge with `slay agent send`, or `slay report ask` the user with what you saw. |
| `done` report | Verify (below), then `slay tasks done <id>`. |

## 6. Plan bar

Send the plan back with specific feedback ("reuse X instead of inlining", "keep the Y callback the task requires") if it:

- takes a quick hack where a sustainable fix fits in scope,
- drops, hides or defers requested behavior,
- adds features or abstractions nobody asked for,
- skips verification (tests, typecheck, build) the change needs,
- assumes things about the code without reading it.

## 7. Verify before done

Read the changed files yourself; run the tests, typecheck or build the change calls for. Not right: send the agent what is wrong (`slay agent send`) and keep supervising.

## 8. Finish

When every task is done or waiting on the user: update the status page, `slay report done` the outcome (or `blocked`), and tell the user in a few lines: done / waiting / failed counts, the questions still open for them, and the status page as `task:<id>` chips per task.

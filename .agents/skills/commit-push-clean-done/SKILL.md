---
name: commit-push-clean-done
description: "Commit the task's work, push it to origin/main, remove the task's worktree, mark the task done"
trigger: auto
---

Finish the current task. User context: $ARGUMENTS

Load the `slay` and `slay-tasks` skills before running the CLI.

Any step fails (conflict, failing hook, leftover changes) → stop and report. Never create a branch or PR, never force-push, never `--no-verify`.

1. **Commit** only this task's changes (explicit paths, no secrets), Conventional Commit message, concise.
2. **Push to main**: `git fetch origin && git rebase origin/main && git push origin HEAD:main`. Anything not straightforward (conflicts, rejected push, unclear state) → `git rebase --abort` if mid-rebase, pause and ask the human.
3. **Check worktree** with `slay tasks view`. If linked, require a clean worktree created for this task. If ownership is unclear, stop and ask.
4. **Report** commit hash + subject.
5. **Finish** with `slay tasks done --force --remove-worktree --keep-pr`. Run it last. It marks the task done, closes its tab, and removes its linked worktree after task agents exit. SlayZone keeps worktrees used by another open task. Keep `--discard-changes` off.

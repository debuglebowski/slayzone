---
name: commit-push-clean-done
description: "Commit the task's work, push it to origin/main, remove the task's worktree, mark the task done"
trigger: auto
---

Finish the current task. User context: $ARGUMENTS

Any step fails (conflict, failing hook, leftover changes) → stop and report. Never create a branch or PR, never force-push, never `--no-verify`.

1. **Commit** only this task's changes (explicit paths, no secrets), Conventional Commit message, concise.
2. **Push to main**: `git fetch origin && git rebase origin/main && git push origin HEAD:main`. Anything not straightforward (conflicts, rejected push, unclear state) → `git rebase --abort` if mid-rebase, pause and ask the human.
3. **Clean up**: only the worktree this task created (the one `slay tasks view` shows linked to it), never any other. Unsure → ask. It must be clean. `cd` to the main checkout, `git worktree remove <path>` (no `--force`), then `slay tasks update --no-worktree-path`.
4. **Report** commit hash + subject.
5. **Done** (last, it stops this agent): `slay tasks done --force`.

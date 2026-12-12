---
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

Use the `slay` CLI to interact with the SlayZone task management system. The current task ID is available via `$SLAYZONE_TASK_ID` and the current project via `$SLAYZONE_PROJECT_ID` (both set automatically in task terminals).

All ID arguments support prefix matching (e.g., `a1b2` matches the full UUID starting with `a1b2`).

To mention a task in a chat message, write `task:<id>` (e.g. `task:1a2b3c4d`, in plain text): SlayZone shows it as a clickable chip with the task's title and state. Artifacts, projects, panels, PRs and commits work the same way (see slay-report).

**`slay` is the only way to change SlayZone data.** Never read or write `$SLAYZONE_ROOT`, `~/.slayzone` or SlayZone's SQLite databases directly: the running app and its computers hold copies that a direct edit silently breaks. If `slay` cannot do something, stop and ask the user.

## Domains

| Skill | Commands | Purpose |
|-------|----------|---------|
| slay-context | — | Ensure root instruction files include SlayZone context |
| slay-tasks | `slay tasks`, `slay tags`, `slay templates` | Task lifecycle, subtasks, tags, templates |
| slay-browser | `slay tasks browser` | Control the task browser panel |
| slay-artifacts | `slay tasks artifacts`, `slay views` | Manage files and folders of tasks and of views (e.g. a daily brief) |
| slay-automations | `slay automations` | Event-driven and cron automations |
| slay-projects | `slay projects` | Project CRUD |
| slay-processes | `slay processes` | Inspect and control running processes |
| slay-pty | `slay pty` | Interact with PTY terminal sessions |
| slay-chat | `slay chat`, `slay agent` | Drive chat-mode agents; one surface for any task's main agent |
| slay-report | `slay report` | An optional progress note during a long turn (never required) |
| slay-panels | `slay panels` | Manage web panels and a task's panel layout |
| slay-auto-title | — | Auto-title tasks from conversation context |
| slay-orchestrate | — | Supervise several tasks' agents (only when the user asks) |

## Other hubs

`slay` reaches every hub the SlayZone app is connected to, through the app (it holds the sign-ins; none needed here):

- `slay projects list` lists every hub's projects, with a HUB column (`hub_id`/`hub_label` in `--json`).
- A task or project id the current hub does not have is found on the app's other hubs, and the command runs there (a note on stderr names the hub). Several hubs have it → error; pick one with `--hub`.
- `slay --hub <label|id> <command>` runs one command on that hub (`slay hub ls` lists the app's hubs).
- On another hub only task data: projects (read), tasks, tags, templates, artifacts, views. Terminals, agents, chat, processes and the browser stay with their own hub.

## Other

- `slay usage [--provider <id|name>] [--json]` — show provider quota usage and reset times from the running desktop app
- `slay init` — bootstrap agent config (append instructions to root file + install skills) for the cwd's project
- `slay init instructions` — print SlayZone agent configuration template
- `slay init skills` — install all built-in slay skills from the marketplace registry
- `slay completions <shell>` — generate shell completions (fish | zsh | bash)

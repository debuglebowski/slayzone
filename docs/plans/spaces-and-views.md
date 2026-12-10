# Spaces, views, events and orchestrators

The design is in the task "Views in the dashboard" (artifacts `overview.md`, `sidebar-builder.html`, `view-panels.html`, `sidebar-blocks.html`). It builds on the layout redesign (`docs/plans/layout-redesign.md`). Each phase ships on its own and keeps existing behavior unless the design replaces it.

Principle: **SlayZone stays dumb.** Agents report events; SlayZone stores them and derives every list, badge and panel. No step bars, question kinds or ranking logic. Orchestration lives in agent instructions.

> **Superseded 2026-12-10 (v0.47, report sunset):** asks are gone — `slay report ask|answer|forward|done|blocked|todo|wait`, hook-mirrored asks (AskUserQuestion, permission prompts, elicitation), the Inbox panel, ✦ Send to agent / handoff, "with X", the board's Asks property, and the Stop-hook "end every turn with a report" gate with its mid-turn nudge. What stays: `slay report note` (optional, mid-turn), a `reply` report the agent's turn-end hook writes (the first line of its last message; the newest note or reply is the headline), TodoWrite `todo`s, Controlled by, and stored rows read as-is. Questions are asked in the agent's own session; orchestrators wait with `slay agent wait --controlled` and answer with `slay agent send`; Needs you is agent state only. The phase notes below describe what shipped in v0.46.

## Phase 1: Events

Status: done (`slay report`, `task_reports` v232, Activity panel, TodoWrite/AskUserQuestion hooks, e2e 256). Claude's permission prompts (`PermissionRequest`) and MCP elicitation (`Elicitation` / `ElicitationResult`) also become asks, answered in the agent's own session and closed when it moves on; an exited agent's open hook asks close ("Agent stopped"). Codex permission prompts are not converted.

- `slay report <type> [text]` stores an event on the current task. Types: `note`, `ask`, `todo`, `answer`, `forward`; unknown types are kept as-is. `--json` takes a whole event.
  - **note:** the newest is the task's headline.
  - **ask:** a short question, `--context`, `--option "Title|Description"` (repeatable), `--artifact <ref>` (repeatable, references to the task's artifacts). Prints the ask id. Non-blocking; `--wait <seconds>` blocks until answered and prints the answer.
  - **todo:** `--id`, `--state open|doing|done`. The last state per id wins.
  - **answer:** `--ask <id>`. Anyone (you or an agent) can answer; the first answer wins, later ones are rejected.
  - **forward:** `--ask <id>`. An orchestrator passes an ask on to you.
- `slay report list [--type] [--open]` reads a task's events.
- Storage: table `task_events` (task-scoped, moves with the task, erased with it). Writes ping the renderer as a task change.
- Answering an ask from the app delivers the answer into the agent's live session (chat: queued message; terminal: submitted text), the same path as `slay agent send`.
- Per-task **Activity** panel: the task's events, newest first; open asks can be answered inline.
- Hooks (later in this phase): Claude's AskUserQuestion and TodoWrite become asks and todos. The conversion runs on the computer, next to prompt capture, because tool inputs never leave the computer today.
- The `slay` skill documents `slay report`.

## Phase 2: Views

Status: done. Views in the tab store (`views.ts`: name, icon, scope, `show`, `badge`, `notify`, `phone`), the Home tab showing the active view (`ViewPage`), the layout engine shared with tasks (`LayoutHostContext`), Configure view (name, icon, project, Show, sidebar badge, Notify me, On the phone, duplicate, delete), a project's 🏠 opening (or making) its view. Panels:
- **Inbox:** open/answered questions across hubs, "with X", Only questions for me, ✦ Send to agent, Take back, referenced artifacts previewed, the asking agent's chat beside the card (C), keys (↑↓/jk, 1–9, D, O).
- **Tasks:** the Home board across projects (status columns merged by id) as List, Board or Map; card properties Project, Asks, Latest note, Progress, Orchestrator; grouping by Orchestrator (nested); Map: a radial tree around You (Orchestrator grouping) or zones per group. Filter/Display per panel.
- **Activity:** Filter (type, project, who), Display (group by none/task/project), day dividers, who badges.
- **Timeline:** a lane per task from agent state history (`task_agent_states` v234, 30 days kept), range Today/24 hours/7 days, Filter, Display, waiting-on-you and agent time; Answer opens the Inbox.
- **Orchestrator:** a picked task's own agent panel (its chat or terminal) in the view; one place per window holds a task's agent (`agentPlace.ts`).
- **Portal:** a picked task's whole page (header, layout, every panel; edits are the task's own). One place per window holds a task's page (`taskPagePlace.tsx`, on the same store as the agent's, `places.ts`): picking a task takes its page from its tab, the switcher after the title picks another, "Open in its tab" gives it back, and the place without it shows "Shown in …" with Show here. Coming on screen takes nothing (moving the page remounts its panels: the browser reloads). Keyboard shortcuts stay off in a Portal. e2e 269.
- **Web page, Artifacts, Artifact:** views own artifacts (`view_artifact_owners`, v235; owner kind task or view; erased with the view); `slay views list`, `slay views artifacts …`.
- Every panel applies the view's project and Show through `useViewTaskFilter`. Notify me raises a desktop notification for new questions (or everything) in the view. e2e 257, 260–264.

- Views are user-created workspaces listed in the sidebar's Views block. One type: a workspace with tab groups, layouts and ⋯ New panel, like a task. Global, optionally scoped to one project.
- Panels: Inbox (open/answered asks, answer inline), Tasks (the Home board as List, Board or Map), Activity (all events), Timeline, Web page, Artifacts, Artifact, Orchestrator (an orchestrator task's chat), Portal (a task's whole page).
- Views own artifacts like tasks do (artifact owner: task or view).

Build decisions:

- **Storage:** per-user setting `views` on the default hub, like `task_layouts`: `{ v: 1, views: [{ id, name, icon, scope: 'all' | projectId, layout }] }`. `layout` is a `TaskLayout` over the view panel kinds.
- **Navigation:** the Home tab hosts the active view. The tab store gets `activeViewId` (saved in `viewState`); none = today's Home board, unchanged. Until phase 3's Views block, the sidebar shows a Views section; clicking a view shows it in the Home tab.
- **Engine:** the task workspace's generic parts (TaskLayoutView, TabGroup, TabStrip, PanelHosts, PanelFrame, LayoutDndProvider) stop reading `TaskPageContext` directly: they read a smaller layout-host context and a panel-kind registry. The task page provides both from what it has today; a view page provides its own. Layout ops stay in `@slayzone/task-contracts/layout`.
- **Data across tasks:** `reports.asks` / `reports.recent` / `reports.digest` / `controls.list` / `timeline.lanes` (every task the caller may see on that hub), read from every signed-in hub and merged on the client (`useAcrossHubs`); an answer, forward or handoff goes to the question's own hub.
- **Older hubs:** `reports.*` and `controls.*` need the hub feature `task-reports`, `timeline.lanes` needs `agent-timeline` (`HUB_FEATURES`); a hub without them is never called (panels say to update it; `api-compat.json`).
- **Phone:** the mobile app's Views tab lists the views marked On the phone (read from the first signed-in hub that has saved views) and answers their questions one card at a time.

## Phase 3: Spaces

Status: done (`spaces.ts`: `spaces` / `activeSpaceId` / `spaceSwitcher` in `viewState`, lenses and `tree*` settings migrated by `legacy-lenses.ts`; blocks rendered by `views/space-blocks/`; the builder in `sidebar/src/spaces/`; the Views block as list, cards or chips with each view's badge; studio zoom 40–140 %; status lines and reasons from every hub; e2e 235, 265).

- Lenses are renamed **spaces** (persisted keys migrated).
- A space is a list of blocks: Tasks (show/filter/group/sort/limit), Projects, Views, Heading, Divider. Header and footer stay fixed.
- Switcher setting: segmented control at the top or bottom, or a footer menu. ⌃1–9 switches.
- Settings → Spaces is a studio: every space as an artboard, blocks in a dock, settings in a popover.

## Phase 4: Orchestrators

Status: done. Controlled by (`task_controls` v233, loops refused; `slay tasks update --controlled-by`, subtasks an agent makes of its own task, the task menu's Controlled by ›), `slay report wait --controlled`, the Inbox's "with X" and Only questions for me, ✦ Send to agent (`handoff` reports) and Take back, the Tasks board's Orchestrator property, grouping and Map, the Orchestrator panel, task chips in chats (`task:<id>`, a full task id or `slayzone://task/<id>`; tasks have no numbers, so `#n` is not a reference; rendered by `@slayzone/refs` in chat, terminals, descriptions, Inbox and mobile, with more kinds — see packages/shared/refs/PACKAGE.md); e2e 258, 259, 263.

- **Controlled by:** a task may be controlled by another task (its orchestrator) and may control others. No loops. Set from a task's ⋯ menu or `slay tasks update <id> --controlled-by <task>`; subtasks an orchestrator creates get it automatically.
- `slay events wait --controlled` blocks until a controlled task reports something.
- Tasks panel: Orchestrator property, grouping by Orchestrator, Map display. Inbox: "with X" and "Only questions for me". ✦ Send to agent on an ask.
- Task references in chats render as chips.

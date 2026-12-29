#!/bin/bash
# The ONE list of unit suites: `pnpm test:unit` locally and the CI unit-tests job.
# Usage: bash packages/shared/test-utils/run-all.sh
#        SLZ_UNIT_DRY=1 bash packages/shared/test-utils/run-all.sh   (registration check only)
#        SLZ_UNIT_LANES=harness bash packages/shared/test-utils/run-all.sh   (one lane: harness
#        or app_and_packages; CI runs each lane as its own job)
#        SLZ_UNIT_WORKERS=all bash packages/shared/test-utils/run-all.sh   (`pnpm test:unit:fast`:
#        one worker per core per lane; the default caps all lanes together at half the
#        cores, see lane_workers in runners.sh)
#
# Strict: exits non-zero if any suite fails, or if any test file under packages/ is
# neither run nor skipped with a reason (require_registered at the bottom). Add a suite:
# one line below with the runner it needs (node suites: `run_harness <file>`, run together
# under vitest.harness.config.ts); a test file nobody registers fails the run. The lines
# below only register; run_suites at the bottom runs them all (see runners.sh).
#
# Needs Node >= 24 (the hub-auth suites use node:sqlite without a flag) and the native
# modules rebuilt for Electron's ABI by the root postinstall (scripts/postinstall.js),
# so do not install with CI_SKIP_POSTINSTALL.

set -e
# shellcheck source=packages/shared/test-utils/runners.sh
source "$(dirname "${BASH_SOURCE[0]}")/runners.sh"

if ! dry_run; then
  NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$NODE_MAJOR" -lt 24 ]; then
    echo "test:unit needs Node >= 24, found $(node -v)" >&2
    exit 2
  fi
  ELECTRON_NODE=$(ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron -p 'process.versions.node + " (electron " + process.versions.electron + ")"') || {
    echo "test:unit: electron cannot run as node (is it installed and rebuilt?)" >&2
    exit 2
  }
  echo "node $(node -v); electron's node $ELECTRON_NODE"
fi

# No suite reaches a hub/relay/task it did not start: every runner strips the caller's
# SLAYZONE_* (caller-env.ts). Run from a task terminal, the CLI REST suites inherited
# its live relay + task id and called the user's real hub. Proved end to end: a nested
# harness run from a poisoned env spawns `slay`, and the sentinel must see no request.
run_harness packages/shared/test-utils/caller-env.test.ts
# Fixture reaper: a test killed before its finally (timeout, SIGKILL'd worker) must not
# leave its spawned supervisors respawning forever against a dead hub.
run_harness packages/shared/test-utils/fixture-reaper.test.ts
# Leak guard: a file that leaves processes running in its own temp dirs fails, and they
# are killed (fixture-guard.ts, installed for every harness file by harness-setup.ts).
run_harness packages/shared/test-utils/fixture-guard.test.ts
# Worker cap for a direct vitest run (half the cores locally): every directory with vitest
# tests has a config applying it, since vitest reads a config only from where it starts.
run_harness packages/shared/test-utils/vitest-workers.test.ts

# Domain handler contract tests touch the harness better-sqlite3 DB (Electron node ABI,
# which every run_harness suite runs under). Paths moved from src/main/ → src/electron/
# in the Wave C2 split; repointed here.
run_harness packages/shared/settings-core/src/server/router.test.ts
run_harness packages/domains/task-terminals/src/server/tab-flags.test.ts
run_harness packages/apps/api/src/routers/hub.test.ts
run_harness packages/domains/tags/src/server/router.test.ts
run_harness packages/domains/projects/src/server/projects-router.test.ts
# App icon badge — settings parse + which statuses count and how they show.
run_harness packages/domains/settings/src/shared/app-badge.test.ts
# With computers, a project's folder is recorded on a computer (create / update /
# refusal leaves no half-made project), never in the hub's projects.path column.
run_harness packages/domains/projects/src/server/project-folders.test.ts
run_harness packages/domains/projects/src/server/task-automation.test.ts
# Project-group ordering — pure named txns (shared top-level sort_order space).
run_harness packages/domains/projects/src/server/project-groups-txns.test.ts
run_harness packages/domains/task/src/server/conversation-healer.test.ts
run_harness packages/domains/task/src/server/ops/permanent-delete.test.ts
run_harness packages/domains/task/src/server/ops/agents-stop-on-remove.test.ts
run_harness packages/domains/content-erasure/src/server/erasure.test.ts
run_harness packages/domains/task-artifacts/src/server/permanent-delete.test.ts
run_harness packages/domains/task-artifacts/src/server/view-owners.test.ts
# Backup pins stay rebuildable for erased tasks; a failed re-pin keeps the old pins.
run_harness packages/domains/task-artifacts/src/server/backup-pins.test.ts
run_harness packages/domains/content-erasure/src/server/admin.test.ts
run_harness packages/domains/content-erasure/src/server/restore.test.ts
run_harness packages/domains/content-erasure/src/server/router.test.ts
run_harness packages/domains/content-erasure/src/server/connections-router.test.ts
run_harness packages/domains/chat-runtime/src/server/computer-erasure.test.ts
run_harness packages/domains/chat-runtime/src/server/owned-uploads.test.ts
run_harness packages/domains/chat-runtime/src/server/upload-staging-async.test.ts
run_harness packages/apps/computer/src/handlers/upload-responsiveness.test.ts
run_harness packages/domains/diagnostics/src/server/content-erasure.test.ts
# Erasure compaction: deferred/coalesced VACUUM, no repeated local steps or acked re-sends,
# retry backoff; diagnostics and computer stores VACUUM only when something was erased.
run_harness packages/domains/content-erasure/src/server/compaction.test.ts
run_harness packages/domains/diagnostics/src/server/content-erasure-compaction.test.ts
run_harness packages/domains/chat-runtime/src/server/erase-stored-task.test.ts
run_harness packages/apps/computer/src/offline-erasure.test.ts
# P3: a torn hook journal / corrupt generations file never stops the host; a hub-rejected event is quarantined.
run_harness packages/apps/computer/src/boot-isolation.test.ts
run_harness packages/apps/cli/src/commands/hub-erasure.test.ts
run_vitest_files 'hub user erasure confirmations' packages/domains/settings/src/client/tabs/HubUsersView.test.tsx
run_vitest_files 'permanent deletion has no undo' packages/domains/tasks/src/client/permanent-delete-undo.test.tsx
run_vitest_files 'board-tasks readers cost O(1) per board patch' packages/domains/task/src/client/useBoardTasks.test.tsx packages/domains/task/src/client/useBoardTasks.remote.test.tsx
run_vitest_files 'task page full row: board fields + task.get for the rest' packages/domains/task/src/client/useTaskFullRow.test.tsx packages/domains/task/src/client/TaskDetailDataLoader.full-row.test.tsx
run_vitest_files 'task view-only readers share one cache listener' packages/domains/projects/src/client/sharing/useIsTaskViewOnly.test.tsx
run_vitest_files 'board roles: each task asks its own hub' packages/domains/projects/src/client/sharing/useBoardRoles.test.tsx
run_vitest_files 'cross-hub move engine: steps, pause, fail, crash recovery' packages/domains/task/src/client/task-move-engine.test.ts packages/domains/task/src/client/task-move-steps-sessions.test.ts
# Every client delete asks first (subtasks too) and reports blocked/incomplete/failed
# results instead of dropping them; a refused delete keeps the task (and its window).
run_vitest_files 'task delete confirmation + result handling' \
  packages/domains/task/src/client/DeleteTaskDialog.test.tsx \
  packages/domains/task/src/client/useSubTasks.test.tsx \
  packages/domains/task/src/client/useTaskPath.test.tsx \
  packages/domains/task/src/client/task-detail/TaskOverviewRow.test.tsx \
  packages/domains/tasks/src/client/TaskContextMenu.delete.test.tsx
# Task context menu: Mark as unread / Mark as read (the dot only).
run_vitest_files 'task context menu: mark unread' \
  packages/domains/tasks/src/client/TaskContextMenu.mark-unread.test.tsx
# Board undo restores what the hub wrote for a named action (block acknowledges...).
run_vitest_files 'board undo: named task actions' \
  packages/domains/tasks/src/client/useUndoableTaskActions.actions.test.tsx
run_vitest_files 'shared task undo log' packages/domains/task/src/client/taskUndo.test.ts
run_harness packages/domains/task/src/server/artifact-watcher.test.ts
run_harness packages/domains/task/src/server/artifact-watcher.linux.test.ts
run_harness packages/domains/task/src/client/views/viewPanelCommands.test.ts
run_vitest_files 'views: Settings › Views page' packages/domains/task/src/client/views/ViewsSettingsPage.test.tsx
# Slay Mode settings: a change before the stored value loads waits for it (spotlight kept).
run_vitest_files 'Slay Mode settings: changes wait for the stored value' \
  packages/domains/task/src/client/slay-mode/useSlayModeSettings.test.tsx
run_vitest_files 'Slay Mode history: undo/redo order, task changes, page actions' \
  packages/domains/task/src/client/slay-mode/slayModeHistory.test.ts \
  packages/domains/task/src/client/slay-mode/taskChange.test.ts \
  packages/domains/task/src/client/slay-mode/slayModePage.test.ts
# v147 first-class agent-session entity — new resolver parity vs the v145 ledger.
# Entity-model B — one-row-per-spawn session lifecycle (spawn→confirm→dead→bind).
# v151 `in-band-clear` origin — CHECK-widening table rebuild. Guards the data copy
# (both tables are DROPped and recreated) + enum↔CHECK sync.
# listTaskSessions — sessions-sidebar grouping + reset cutoff (was unregistered).
# v156 `user-selected` origin (session switch) + v157 session_deletions tombstones
# (session delete). Covers the CHECK-widening rebuild's data copy AND the ops.
# Terminal agent sessions are scoped per tab (v201): resolve/reset/pick/prune per tab.
# agent-prompts capture + the deleted-session filter on listPromptsForTask.
run_harness packages/domains/task-terminals/src/server/task-terminals-router.test.ts
# Wave-1 hub/computer split — exec-domain DB access moved behind injectable ops seams.
run_harness packages/domains/terminal/src/server/runtime/chat-data-ops.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-handlers.test.ts
# Codex chat models through the chat ops: getModels / getModel / setModel against the CLI's model/list (X1).
run_harness packages/domains/terminal/src/server/runtime/chat-handlers-codex.test.ts
# Antigravity chat through the chat ops: models, effort, permission modes, cli-command-details.
run_harness packages/domains/terminal/src/server/runtime/chat-handlers-antigravity.test.ts
# A local chat start probes the login-shell PATH without blocking the event loop.
run_harness packages/domains/terminal/src/server/runtime/chat-handlers-login-path.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-queue-data.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-queue-handlers.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-attachment-guard.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-session-ledger.test.ts
run_harness packages/domains/task/src/server/ops/worktree-exec-adapters.test.ts
run_harness packages/domains/task/src/server/ops/exec-boundary.test.ts
# GHSA-27r3-jxmh-p828: compressed request bodies are refused 415 on /mcp and /api/*
# (one compressed frame + trailing bytes crashed the process); one way to build a parser.
run_harness packages/apps/api/src/http/json-body.test.ts
# T-104: no id escapes into a path. Bad task/project ids refused by every fixed tRPC
# procedure (login off and on), REST archive-many and MCP; the data dir stays intact.
run_harness packages/apps/api/src/path-ids.test.ts
# worktree computer state for the Trash purge (R5-1)
run_harness packages/apps/hub/src/worktree-computer-state.test.ts
# Hub notices its own wake from sleep (automation catch-up, no desktop needed).
run_harness packages/apps/hub/src/wake-watchdog.test.ts
# Trash purge waits for the worktree computer (R5-1)
# Trash purge removes a worktree on the computer it was made on (R6 follow-up)
run_harness packages/apps/hub/src/trash-purge-worktree-owner.test.ts
# machine-local settings never exported or imported (R3-2)
run_harness packages/apps/api/src/export-import-machine-local.test.ts
# Final review H1: cron catch-up waits for the computer, runs once on connect.
run_harness packages/domains/automations/src/server/engine-catchup.test.ts
# P1: every tRPC procedure, REST route and MCP tool, called as user B with every
# path field set to a canary on the hub's disk: none may read, list or write it.
run_harness packages/apps/api/src/hub-disk-canary.test.ts
# Round-8 review regressions on the hub's own disk (P1 paths, P2 tie).
run_harness packages/apps/api/src/routers/review-regressions-hub-disk.test.ts
# N5: a repeated directory-tree access check does not stat every root's folders again.
run_harness packages/apps/api/src/access-tree-cost.test.ts
# N3: a ws subscription stopped during its async middlewares never subscribes
# (tRPC < 11.29 dropped that stop, leaking until close; fixed upstream, guarded here).
run_harness packages/apps/api/src/ws-subscription-stop-race.test.ts
run_harness packages/apps/hub/src/computer-auth.test.ts
run_harness packages/apps/hub/src/computer-probes.test.ts
run_harness packages/apps/hub/src/computer-exec-run.test.ts
run_harness packages/apps/hub/src/git-op-gate.test.ts
run_harness packages/apps/hub/src/git-op-owner-boundary.test.ts
run_harness packages/apps/hub/src/computer-request-authorizer.test.ts
run_harness packages/apps/hub/src/path-owner-agreement.test.ts
# Round-6 review regressions (L3 case folding, L4 disabled computer, L6 path aliases):
# part of `pnpm test:review-regressions` (review-regressions.mjs).
run_harness packages/apps/hub/src/review-regressions-owner.test.ts
# Round-6 L3 on any OS: a case-insensitive hub disk (mocked) must not fold a computer's path.
run_harness packages/apps/hub/src/review-regressions-l3-folding-hub.test.ts
# Round-6 L4 through the real gateway: a disabled computer refuses new work before sending.
run_harness packages/apps/hub/src/computer-disabled-gateway.test.ts
# Routing the filesystem to computers put the local computer's [homedir()] jail in
# front of work the desktop used to do unjailed. This pins the widening policy
# that keeps a project outside $HOME from silently breaking.
run_harness packages/apps/hub/src/local-computer-roots.test.ts
# T-19: a computer works only for its owner — bindings, auto-pick, the exec gate.
run_harness packages/apps/hub/src/computer-placement.test.ts
run_harness packages/apps/hub/src/direct-link.test.ts
run_harness packages/apps/hub/src/trpc-connections.test.ts
# A /trpc socket's sign-in: refused (4401 for a client that asks), none, pending (re-checked).
run_harness packages/apps/hub/src/trpc-auth-refusal.test.ts
# /trpc heartbeat: pings, terminates a socket silent for the /computers window.
run_harness packages/apps/hub/src/trpc-socket-heartbeat.test.ts
run_harness packages/apps/hub/src/trpc-socket-status.test.ts
run_harness packages/apps/hub/src/trpc-socket-status.server.test.ts
# An open /trpc socket fenced by persisted IdP-role state changed by another runtime.
run_harness packages/apps/hub/src/trpc-live-fence.test.ts
# The IdP-role mode through native hub routes + the shared contract's acceptance suite.
run_harness packages/apps/hub/src/idp-roles-acceptance.test.ts
run_harness packages/apps/hub/src/chat-direct-write.test.ts
run_harness packages/apps/hub/src/chat-relay-watch.test.ts
run_harness packages/apps/hub/src/user-access.test.ts
# Disabling a computer: which requests start new work, and what blocks disabling one.
run_harness packages/apps/hub/src/computer-new-work.test.ts
# Project folders: the ordered sequence each computer goes through on connect
# (refresh, legacy paths → pending, widen, deliver, default backfill) and user folder
# changes, serialized per computer so a refresh can never undo a folder just set.
run_harness packages/apps/hub/src/computer-project-sync.test.ts
# P3: hub erasure fan-out — one task fails alone; partial replies survive an unreachable computer.
run_harness packages/apps/hub/src/erasure-fanout.test.ts
run_harness packages/apps/hub/src/computer-data-handoff.test.ts
run_harness packages/apps/hub/src/computer-task-paths.test.ts
run_harness packages/apps/hub/src/computer-session-owners.test.ts
run_harness packages/apps/hub/src/terminal-disposal.test.ts
run_harness packages/apps/hub/src/computer-move.integration.test.ts
run_harness packages/domains/task/src/server/computer-move.test.ts
run_harness packages/domains/task/src/server/register-moved-chats.test.ts
run_harness packages/domains/task/src/server/agent-facts.test.ts
# A task-scoped request (spawn, exec, file/git read) waits for the task's staged paths.
run_harness packages/apps/hub/src/task-path-request-gate.test.ts
# A restored chat's invoke delivers its staged settings first; open chats re-read them.
run_harness packages/apps/hub/src/computer-chat-settings-handoff.test.ts
run_harness packages/apps/hub/src/computer-task-data.test.ts
# Calls needing a computer wait for the local computer to enroll after boot (never the hub disk).
run_harness packages/apps/hub/src/local-computer-boot-gate.test.ts
# §9 Phase 8: the hub boot drops the legacy chat tables once every chat migrated; a
# failed drop is a Needs-attention fault, never a failed boot.
run_harness packages/apps/hub/src/legacy-chat-tables-boot.test.ts
# P3 Needs attention: computer faults mirrored to the hub (snapshot replace), Retry/Discard, per-hub visibility.
run_harness packages/apps/hub/src/item-faults.test.ts
# The hub composes the schema boot (migrations + domain boot steps).
run_harness packages/apps/hub/src/bootstrap-schema.test.ts
# Schema ownership: the hub migrates in EVERY mode. Pins that openServerDatabase
# has no opt-out and that a re-open neither re-migrates nor mints a 2nd backup.
run_harness packages/apps/hub/src/supervised-bootstrap.test.ts
# The hub's data + diagnostics DBs run on worker threads: a long query never freezes
# the hub event loop, and every SlayzoneDb op (errors + codes, Buffers, txns, backup,
# close) behaves as it did in-process.
run_harness packages/apps/hub/src/db.test.ts
# Diagnostics retention ownership: an unsupervised hub prunes its own diagnostics
# (rows + blobs; only the desktop host used to, so standalone hubs grew forever);
# a supervised hub leaves the shared file to its host.
run_harness packages/apps/hub/src/diagnostics-retention.test.ts
# Host-kill stamp: fires where the pty sessions are (the side-car), not on the
# host, whose session registry has been empty since slice 9.
# Chat agents' state changes reach clients on pty.onStateChange (chat session id, same
# shape, owner-gated) — before, only the hub's own listeners saw them.
run_harness packages/apps/hub/src/chat-state-push.test.ts
# Hub — idle-close wiring: the hub runs the sweep + config + browser engagement
# touch (all were host-only after slice 9, so idle-close never fired).
run_harness packages/apps/hub/src/idle-close.test.ts
# Push-on-edit listens on the bus the task ops actually emit on. The host held the
# only listeners, on an ipcMain the ops stopped using at the slice-9 cutover.
run_harness packages/apps/hub/src/integrations-push.test.ts
# Pull-sync pollers: v0.35.0's host started them; the move to the hub dropped the call.
run_harness packages/apps/hub/src/integrations-pollers.test.ts
# Processes / integrations switched off (T-04, T-05, T-07), end to end over tRPC.
run_harness packages/apps/hub/src/switch-refusals.test.ts
# Hub-local exec and project files refused with processes switched off (T-06).
run_harness packages/apps/hub/src/local-exec-refusals.test.ts
# A bad processes.* input is a clean error, never a hub exit (T-102): the built hub with
# processes on (desktop, login) and off (Normain).
run_harness packages/apps/hub/src/processes-bad-input.test.ts
# N1: a hub-local path read needs a root the caller may access — the built hub with
# login refuses user B's /dev/fd/<hub db> and a file in no root; the desktop's hub
# still copies the latter.
run_harness packages/apps/hub/src/hub-local-path-reads.test.ts
# Backup follows the DB. Pins the restore SEQUENCE (relaunch last — it kills this
# process) and that restore is refused on a hub the client merely connects to.
run_harness packages/apps/hub/src/backup.test.ts
run_harness packages/apps/hub/src/credentials-key.test.ts
run_harness packages/apps/hub/src/credential-compaction.test.ts
run_harness packages/apps/hub/src/credentials-secret-input.test.ts
run_harness packages/apps/hub/src/hub-restart.test.ts
run_harness packages/apps/hub/src/hub-shutdown.test.ts
run_harness packages/apps/hub/src/root-lock.test.ts
run_harness packages/apps/hub/src/restore-swap.test.ts
run_harness packages/apps/hub/src/restore-restart.test.ts
run_harness packages/apps/hub/src/chat-backup.test.ts
run_harness packages/apps/hub/src/backup-blobs.test.ts
run_harness packages/apps/hub/src/backup-pins-review.test.ts
# The E2E-only raw-SQL route. The GATE is the point: arbitrary SQL on a listener
# that faces the internet in remote mode, so its absence must be asserted.
run_harness packages/apps/hub/src/dev-sql.test.ts
# Restart-restore seam: the side-car must install the `was_spawned` recorder and
# set the shutdown gate before teardown, or a restart drops every agent.
run_harness packages/apps/hub/src/tab-flag-recorders.test.ts
# Client↔hub /trpc connection-context seam — windowId parse + bearer→principal verify (real hub-auth).
run_harness packages/apps/hub/src/hub-trpc-context.test.ts
# Account commands over real hub-auth + app DB: disable revokes BOTH session classes.
run_harness packages/apps/hub/src/hub-users.test.ts
# Leavers + session lifetimes (T-12): disable ends bearer, szw_, open sockets and owned
# computers, keeps every row; the hourly Entra re-check through fake timers + fake Entra.
run_harness packages/apps/hub/src/leavers.test.ts
# HTTP twin of the above — /api/* + /mcp bearer gate (exemptions, no loopback bypass,
# fail-closed) driven over a real listener with a real better-auth session.
run_harness packages/apps/hub/src/rest-auth.test.ts
# Task CLI delegates through the authenticated computer connection, with session
# capabilities, streaming, current owner checks and a real bundled CLI round trip.
run_harness packages/apps/computer/src/cli-relay.test.ts
run_harness packages/apps/hub/src/cli-relay.test.ts
run_harness packages/apps/hub/src/cli-relay-integration.test.ts
# Project ownership (T-16): the boot backfill over real hub-auth + app DB, and the
# same through the real built hub against a v168 database (upgrade).
run_harness packages/apps/hub/src/ownership-backfill.test.ts
run_harness packages/apps/hub/src/ownership-boot.test.ts
# Every project-create surface (tRPC, REST, import; MCP has none) stores its owner.
run_harness packages/apps/api/src/project-owner-surfaces.test.ts
run_harness packages/apps/api/src/settings-host-wiring.test.ts
# Session retention (T-23): the sweep and its schedule, then through the built hub.
run_harness packages/apps/hub/src/session-retention.test.ts
run_harness packages/apps/hub/src/session-retention-boot.test.ts
# Owner checks (T-17): the one access function over a real DB, then two users on a real
# hub with login (ids, lists, live streams, admin) and the desktop's hub with login off.
run_harness packages/apps/api/src/access.test.ts
# T5: tasks and projects decided in bulk, exactly as one by one; a tab change re-decides
# only tabs and that task's sessions; the board cut's DB cost + slow-filter diagnostic.
run_harness packages/apps/api/src/access-batch.test.ts
run_harness packages/apps/api/src/access-invalidation.test.ts
run_harness packages/apps/api/src/owner-gate-cost.test.ts
# Per-keystroke owner gate: one cached access scope per socket principal + computer;
# "user owns computer" cached per user+computer, invalidated by ownership changes.
run_harness packages/apps/api/src/computer-access.test.ts
run_harness packages/apps/api/src/owner-gate-keystrokes.test.ts
run_harness packages/apps/api/src/move-lock.test.ts
run_harness packages/apps/api/src/task-file-confinement.test.ts
run_harness packages/apps/hub/src/owner-checks.test.ts
run_harness packages/apps/hub/src/owner-checks-login-off.test.ts
run_harness packages/apps/hub/src/access-revocation-live.test.ts
# Sharing (T-100): members, roles, private tasks and grants for four users on a real
# hub with login; a shared computer-held artifact moving to the hub.
run_harness packages/apps/hub/src/sharing.test.ts
# Board revisions: task.loadBoardChanges cut to the caller; an access change reloads.
run_harness packages/apps/hub/src/board-changes.test.ts
# The Claude app's tools on a shared project: agent switch, project by name, feeds, prefixes.
run_harness packages/apps/hub/src/mcp-app-access.test.ts
run_harness packages/apps/hub/src/artifact-promotion.test.ts
# Owner checks over REST, MCP and agent hooks (T-18): two users on a real hub with
# login (ids, lists, artifact files, relayed hooks, admin), then login off.
run_harness packages/apps/hub/src/owner-checks-http.test.ts
run_harness packages/apps/hub/src/owner-checks-http-login-off.test.ts
# Owner-check leftovers (T-101/T-105/T-106): own-content export, MCP sessions bound to
# their opener, admin routes decided by owner — with login, then the desktop's hub.
run_harness packages/apps/hub/src/owner-checks-admin.test.ts
run_harness packages/apps/hub/src/owner-checks-admin-login-off.test.ts
# Upload procedures never copy the hub's own files (DB, auth store, SSO key) or another
# user's to a caller, and read nothing off the hub's disk with processes off (T-107).
run_harness packages/apps/api/src/routers/upload-sources.test.ts
# N1: the other hub-local path procedures (file probe/opener, export/import test ops,
# AI config, file editor, git, tests panel) refuse a path in no root and /dev/fd.
run_harness packages/apps/api/src/routers/hub-local-paths.test.ts
# WS twin of the same boundary — the /trpc upgrade origin guard. Was an untestable
# closure inside startServer; extracted so the "Origin: null is every sandboxed
# iframe on the web" case is actually asserted.
run_harness packages/apps/hub/src/ws-origin.test.ts
run_harness packages/apps/hub/src/browser-request-guard.test.ts
run_harness packages/apps/hub/src/browser-request-guard-server.test.ts
run_harness packages/apps/hub/src/browser-request-guard-login-hub.test.ts
# Wave-2 hub/computer split — OS-level exec routed behind injectable spawn-backend seams.
run_harness packages/domains/terminal/src/server/runtime/pty-backend.test.ts
# Agent-start tracker behind the sidebar's startup card (queued / booting per agent).
run_harness packages/domains/terminal/src/server/runtime/agent-starts.test.ts
# The hub decides an agent's computer and folder before the spawn (task sessions and
# the project-wide agent panel); an explicit folder wins, none known = none guessed.
run_harness packages/domains/terminal/src/server/runtime/spawn-target.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-size.test.ts
# Doctor asks the task's computer whether node-pty can start terminals there.
run_harness packages/domains/terminal/src/server/runtime/runtime-doctor.test.ts
# Idle sweep runs windowless: idle-close countdown/hibernate + silence-timer idle flip.
run_harness packages/domains/terminal/src/server/runtime/idle-sweep.test.ts
# Hub-local pty/chat spawn refused with processes switched off; routed spawns unaffected.
run_harness packages/domains/terminal/src/server/runtime/hub-local-spawn-switch.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-proc-handle.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-process-flow.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-control-continuation.test.ts
run_harness packages/apps/computer/src/connector-readiness.test.ts
# node-pty optional in the published hub (T-30): loaded on the first local spawn, never at
# import; missing → a clear refusal at that spawn.
run_harness packages/domains/terminal/src/server/runtime/node-pty-optional.test.ts
run_harness packages/apps/api/src/routers/computers.test.ts
# Hub↔computer install handshake — boots the built hub+computer bins, isolated (tmp
# home/store, ports 0, scrubbed env), asserts the computer enrolls + the real
# dev/prod DBs stay byte-unchanged. The bundles are built by the harness globalSetup.
run_harness packages/apps/hub/src/install-handshake.test.ts
run_harness packages/apps/hub/src/web-login-routing.test.ts
# Web shell served by every hub (login off / on / desktop app); builds dist/web if absent.
run_harness packages/apps/hub/src/web-assets-served.test.ts
# Boot rules B1-B5, B7-B11, B13, B14 driven through the REAL built hub: each refusal exits
# non-zero before the hub touches its data dir; the defaults boot on loopback; a reachable
# hub behind a public address boots with login + secret and mints a pin-less wss token.
run_harness packages/apps/hub/src/hub-boot.test.ts
# The built hub boots with node-pty, bufferutil and utf-8-validate unresolvable (T-30).
run_harness packages/apps/hub/src/optional-natives-boot.test.ts
# T-11: a reachable hub writes no generated secret under ROOT and logs none (known
# values grepped in logs, stdout/stderr and every file); B17 + the loopback→reachable
# upgrade keeps sessions and enrolled computers.
run_harness packages/apps/hub/src/secrets-at-rest.test.ts
# Scoped browser sessions (mint/verify/revoke over a real migrated SlayzoneDb) —
# the credential a web login mints, distinct from a full better-auth session.
run_harness packages/apps/hub/src/web-sessions.test.ts
# Password sign-in off (T-10): every password route 403s with the switch code before the
# gate; break-glass (O-9) opens/closes with the switch over real hub-auth + app DB.
run_harness packages/apps/hub/src/password-switch.test.ts
run_harness packages/domains/task-contracts/src/conversation-heal.test.ts
run_harness packages/domains/task/src/client/card-water-fill.test.ts
# Camera → terminal: is the task's terminal on this device (a local path means something there)?
run_harness packages/domains/task/src/client/terminal-on-this-device.test.ts
# Workflow columns — statuses shared by several projects (bulk status menu).
run_harness packages/shared/workflow/src/columns.test.ts
run_harness packages/shared/workflow/src/triage.test.ts
# Tab store — Home-icon nav forces home/kanban tab across project switch.
run_harness packages/domains/tabs-state/src/useTabStore.test.ts
# Warm-pool report: pushed per hub only when it changes; focus; resent on reconnect.
run_harness packages/domains/tabs-state/src/warm-push.test.ts
run_harness packages/domains/tabs-state/src/spaces.test.ts
run_harness packages/domains/tabs-state/src/spaces-migration.test.ts
run_harness packages/domains/tabs-state/src/views.test.ts
run_harness packages/domains/tabs-state/src/nav-history.test.ts
run_harness packages/domains/tabs-state/src/tree-display.test.ts
run_harness packages/domains/tabs-state/src/view-tasks.test.ts
run_harness packages/domains/tabs-state/src/task-conditions.test.ts
run_harness packages/domains/tabs-state/src/open-tabs-sync.test.ts
run_harness packages/domains/tabs-state/src/server/router.test.ts
run_harness packages/domains/push/src/server/router.test.ts
run_harness packages/domains/push/src/server/attention-push.test.ts
run_harness packages/domains/push/src/server/expo-client.test.ts
run_harness packages/domains/slack/src/manifest.test.ts
run_harness packages/domains/slack/src/server/commands.test.ts
run_harness packages/domains/slack/src/server/run-mode.test.ts
run_harness packages/domains/slack/src/server/markup.test.ts
run_harness packages/domains/slack/src/server/socket-mode.test.ts
run_harness packages/domains/slack/src/server/web-api.test.ts
run_harness packages/domains/slack/src/server/service.test.ts
# Explode-mode layout — column-major packing, whole-pixel rects, swap/reconcile order.
run_harness packages/domains/app-shell/src/client/explodeLayout.test.ts
run_harness packages/domains/terminal/src/client/focus-loss-diag.test.ts
run_harness packages/domains/terminal/src/client/catch-up-merge.test.ts
run_harness packages/domains/terminal/src/client/catch-up-controller.test.ts
run_harness packages/domains/sidebar/src/views/projectGrouping.test.ts
run_harness packages/domains/tabs-state/src/tree-grouping.test.ts
run_harness packages/domains/sidebar/src/views/projectDrop.test.ts
run_harness packages/domains/tabs-state/src/task-lists.test.ts
run_harness packages/domains/tabs-state/src/tree-visibility.test.ts
run_harness packages/domains/tabs-state/src/space-tasks.test.ts
run_harness packages/domains/tabs-state/src/slay-mode-space.test.ts
run_harness packages/domains/sidebar/src/views/tree-view/task-lists.test.ts
# Tasks blocks: where tasks arriving in a section go (manual order), and their glow.
run_harness packages/domains/tabs-state/src/section-arrivals.test.ts
run_vitest_files 'spaces: Needs-you list holds still; arrivals placed + glow' \
  packages/domains/sidebar/src/views/space-blocks/useHeldOrder.test.tsx \
  packages/domains/sidebar/src/views/space-blocks/useSectionArrivals.test.tsx
run_harness packages/domains/sidebar/src/views/space-blocks/viewDrop.test.ts
run_vitest_files 'spaces: builder undo / redo; a block hidden when empty, folded; group order' \
  packages/domains/sidebar/src/spaces/useSpacesHistory.test.tsx \
  packages/domains/sidebar/src/views/space-blocks/BlockFrame.test.tsx \
  packages/domains/sidebar/src/spaces/GroupOrderField.test.tsx
run_vitest_files 'spaces: switcher, studio focus, Views block' \
  packages/domains/sidebar/src/spaces/SpaceSwitcher.test.tsx \
  packages/domains/sidebar/src/spaces/SlayModeSpaceMenu.test.tsx \
  packages/domains/sidebar/src/spaces/useStudioFocus.test.tsx \
  packages/domains/sidebar/src/views/space-blocks/ViewsBlock.test.tsx
run_harness packages/domains/sidebar/src/views/space-blocks/reviews-block.test.ts
run_vitest_files 'spaces: Reviews block (list, one row, clicks)' \
  packages/domains/sidebar/src/views/space-blocks/ReviewsBlock.test.tsx
run_harness packages/domains/tasks/src/client/sidebar-order.test.ts
run_harness packages/domains/tasks/src/client/insert-created-row.test.ts
run_harness packages/domains/tasks/src/client/scratch-task.test.ts
# The desktop notification for a task the hub woke from its snooze.
run_harness packages/domains/tasks/src/client/snooze-wake-notice.test.ts
# Triage: intake/actions schema, view model, board hiding, Triage view + sidebar block + project setting.
run_harness packages/domains/task-contracts/src/triage.test.ts
run_harness packages/domains/task-contracts/src/needs-attention.test.ts
run_harness packages/domains/task-contracts/src/turn-time-estimate.test.ts
run_harness packages/domains/task-contracts/src/agent-group.test.ts
# Snooze masks unread + unacknowledged; waking sets both (snooze.ts).
run_harness packages/domains/task-contracts/src/snooze.test.ts
run_harness packages/domains/task-contracts/src/snooze-text.test.ts
run_harness packages/domains/task-contracts/src/snooze-time.test.ts
run_harness packages/domains/task-contracts/src/completion-links.test.ts
# A blocked task's block in words (Slay Mode's Queue panel, Blocked group).
run_harness packages/domains/task/src/client/blocked-describe.test.ts
run_vitest_files 'Slay Mode queue panel: Snoozed + Blocked groups, Unsnooze / Unblock' \
  packages/domains/task/src/client/slay-mode/SlayModeQueuePanel.test.tsx \
  packages/domains/task/src/client/slay-mode/taskWake.test.ts
run_vitest_files 'snooze: dialog + header button' \
  packages/domains/task/src/client/SnoozeDialog.test.tsx \
  packages/domains/task/src/client/layout/header/SnoozeButton.test.tsx
run_harness packages/domains/task/src/client/taskKeysOwner.test.ts
run_vitest_files 'task page load' packages/domains/task/src/client/taskPageLoad.test.tsx
# Fast task open: one `task.openPage` round trip, its parts primed for the page's own
# reads, and the duplicate reads it used to make (tab list, child repos, agents,
# single-key settings, the dev-server buffer scan).
run_harness packages/domains/task/src/server/task-page.test.ts
run_harness packages/apps/api/src/routers/task-open-page.test.ts
run_vitest_files 'fast task open: primed reads, hover prefetch, merged reads' \
  packages/shared/transport/src/client/primedReads.test.ts \
  packages/shared/transport/src/client/settingsGetManyLink.test.ts \
  packages/domains/task/src/client/taskPage.test.ts \
  packages/domains/task/src/client/taskPage.timing.test.ts \
  packages/domains/task/src/client/taskHoverPrefetch.test.tsx \
  packages/domains/task-terminals/src/client/effective-setting.test.ts \
  packages/domains/terminal/src/client/pty-attach.test.ts \
  packages/domains/terminal/src/client/restored-scrollback.test.ts \
  packages/domains/worktrees/src/shared/child-repos.test.ts
run_vitest_files 'spaces: condition builder' packages/domains/sidebar/src/spaces/ConditionBuilder.test.tsx
run_harness packages/domains/task-contracts/src/needs-you-notice.test.ts
run_harness packages/domains/tabs-state/src/triage-view.test.ts
run_harness packages/domains/tasks/src/client/triage-filter.test.ts
run_harness packages/domains/tasks/src/client/triage/triage-model.test.ts
run_vitest_files 'triage: list keys + actions, sidebar block, project intake setting' \
  packages/domains/tasks/src/client/triage/TriageList.test.tsx \
  packages/domains/sidebar/src/views/space-blocks/TriageBlock.test.tsx \
  packages/domains/settings/src/client/view/ProjectTriageSettings.test.tsx \
  packages/domains/task/src/client/DuplicateLinksCard.test.tsx
# Task findings: the badge and the card (what an agent did outside SlayZone).
run_vitest_files 'task findings: badge + card' \
  packages/domains/task/src/client/task-detail/TaskFindings.test.tsx
# A view's Tasks panel: its saved settings, groupings across projects and by
# orchestrator, and the Map's layout.
run_harness packages/domains/tasks/src/client/view-board/boardState.test.ts
run_harness packages/domains/tasks/src/client/view-board/groups.test.ts
run_harness packages/domains/tasks/src/client/view-board/mapLayout.test.ts
# listForTask scoping — null taskId (Home/project view) must not leak other projects' processes.
run_harness packages/domains/processes/src/server/process-manager.test.ts
# Background processes on a computer: async resolve per spawn, no hub pid work, timer errors become status.
run_harness packages/domains/processes/src/server/process-routing.test.ts
# Persistence seam — fake ProcessPersistence records insert/update/remove; loadAll hydration.
run_harness packages/domains/processes/src/server/process-persistence.test.ts
# Spawn backend seam — fake routed ProcessBackend streaming/exit/autoRestart/kill.
run_harness packages/domains/processes/src/server/process-backend.test.ts
# Processes switched off: no persisted row loaded, every spawn path refused; the default backend refuses too.
run_harness packages/domains/processes/src/server/process-switch.test.ts
# Start/stop/restart contract over a routed backend; no computer = "connect a computer", never a local child.
run_harness packages/domains/processes/src/server/process-routed-lifecycle.test.ts
# Processes switched off but routed to computers: rows load, starts go to the computer.
run_harness packages/domains/processes/src/server/process-switch-routed.test.ts
# Spawn preparer (local roots widened before a spawn) + written listener.
run_harness packages/domains/processes/src/server/process-spawn-preparer.test.ts
run_harness packages/domains/ai-config/src/server/ai-config-router.test.ts
run_harness packages/domains/ai-config/src/server/ai-config-routing.test.ts
run_harness packages/domains/file-editor/src/server/file-editor-router.test.ts
run_harness packages/domains/file-editor/src/server/watcher.test.ts
run_harness packages/domains/file-editor/src/server/workspace-fs-none.test.ts
# Raw byte slices of a workspace file (GET /api/files/raw streams previews from them).
run_harness packages/domains/file-editor/src/server/read-bytes.test.ts
run_harness packages/domains/diagnostics/src/electron/service.test.ts
# Write-queue batching: deferred flush, error/batch-size triggers, queue-cap drop event.
run_harness packages/domains/diagnostics/src/electron/batching.test.ts
# Write-queue flush timer never holds a process open; beforeExit flushes what it held.
run_harness packages/domains/diagnostics/src/server/flush-on-exit.test.ts
run_harness packages/domains/diagnostics/src/server/chat-privacy.test.ts
# Uncaught/rejected errors keep their identity (class/code/syscall/errno) for the privacy filter.
run_harness packages/domains/diagnostics/src/electron/error-payload.test.ts
# Client diagnostics calls: a scoped (web) session skips what the hub would refuse.
run_harness packages/domains/diagnostics/src/client/record.test.ts
# Sidecar build identity — /health + getServerBuildInfo (pure; plans/sidecar-staleness.md P1)
run_harness packages/apps/hub/src/build-info.test.ts
# /health identity + loopback gating — the multi-hub discovery channel
# (plans/hub-lifecycle-and-discovery.md P1). PLAIN node: three tests dial this machine's
# own non-loopback LAN address, and on macOS a LAN connect from inside Electron.app is
# gated by its "Local Network" privacy permission — seen hanging there until granted,
# and every new Electron binary (an upgrade) asks again. Plain node passed throughout.
run_harness_node packages/apps/hub/src/health.test.ts
run_harness_node packages/apps/hub/src/computer-upgrade-status.test.ts
run_harness_node packages/shared/platform/src/computer-launcher.test.ts
run_harness_node packages/domains/computer-runtime/src/runtime.test.ts
# A closed window's warm-pool tab counts are dropped (after a reconnect grace).
run_harness packages/apps/hub/src/warm-window-sockets.test.ts
# Each computer's warm pool (size, used) from its heartbeats; a change re-plans the pool.
run_harness packages/apps/hub/src/warm-pool-reports.test.ts
run_harness packages/apps/hub/src/web-assets.test.ts
run_harness packages/apps/hub/src/export-frame.test.ts
# Hub port block — hubs bind a KNOWN range so `slay hub ls` can find them (P3).
# git is spawned by absolute path (cached per PATH, re-resolved when PATH changes or the
# binary is gone); no production code spawns a bare `git`.
run_harness packages/shared/platform/src/resolve-command.test.ts
run_harness packages/shared/platform/src/git-command-sites.test.ts
run_harness packages/shared/platform/src/hub-port-block.test.ts
# Multi-hub discovery — /health sweep of the port block; no pidfile/registry (P4).
run_harness packages/shared/platform/src/hub-discovery.test.ts
run_harness packages/shared/platform/src/direct-link.test.ts
run_harness packages/shared/platform/src/bounded-reads.test.ts
# OS-supervisor units (launchd/systemd) behind `slay hub create` + `slay computer
# create` — generated file CONTENT only; never registers with the real supervisor (P5).
run_harness packages/shared/platform/src/service-unit.test.ts
# The vitest fs module cache key: an import whose resolution can move must change it.
run_harness packages/shared/test-utils/fs-module-cache.test.ts
# The scripted fake `claude` CLI the chat e2e group and transport tests drive.
run_harness packages/shared/test-utils/fake-claude/fake-claude.test.ts
run_harness packages/shared/test-utils/chat-long-session/long-session.test.ts
# Recorded real-CLI transcripts (fake replay + drift check input): shape + no personal data.
run_harness packages/shared/test-utils/fake-claude/transcripts.test.ts
# Fake CLI token streaming + command tasks (chat plan 3.2 / 3.9).
run_harness packages/shared/test-utils/fake-claude/fake-claude-streams.test.ts
# expectKnownBug: marks one assertion as a known open bug without masking setup failures.
run_harness packages/shared/test-utils/known-bug.test.ts
# Fake `codex app-server` (Codex chat e2e + driver tests): JSON-RPC defaults as recorded, scripts, replay.
run_harness packages/shared/test-utils/fake-codex/fake-codex.test.ts
# Recorded real codex app-server transcripts: shape, pinned version, no personal data.
run_harness packages/shared/test-utils/fake-codex/transcripts.test.ts
# `slay hub` end-to-end: boots two REAL hubs in temp roots, then drives ls /
# --hub targeting / stop through the built CLI bundle, and asserts the
# supervised-hub refusal. Spawns hubs directly (never `hub start`), so no
# launchd/systemd unit is ever installed by the suite.
run_harness packages/apps/cli/src/commands/hub-lifecycle.test.ts
# Device sign-in (T-14): `slay hub login` against the REAL built hub with Entra sign-in
# on and password off (local fake Entra), browser approval with MFA, bearer on REST,
# denial, no token without MFA, audit; plus the CLI's password path (no more
# MISSING_OR_NULL_ORIGIN).
run_harness packages/apps/hub/src/hub-device-sign-in.test.ts
# The native app's Microsoft sign-in (PKCE code → `slayzone://`) through the REAL built
# hub (same fake Entra, sso-hub-harness.ts): confirm page, code exchange, bearer on REST,
# replay revokes, no open redirect, audit without secrets, token route flood-limited.
run_harness packages/apps/hub/src/hub-app-sign-in.test.ts
# `slay hub login` opens only an approval page on the hub's own host. Pure.
run_harness packages/apps/cli/src/hub-sign-in.test.ts
# `slay computer` end-to-end: boots a REAL hub in a temp root, mints a join token over
# its loopback REST channel, then drives `computer create` through the built CLI and
# asserts the computer ENROLLS (a computer has no /health to probe — its own
# `mode:"enroll"` line and its credential file are the evidence). Forces the
# unsupervised branch (SLZ_FORCE_NO_SERVICE=1), so no launchd/systemd unit is ever
# installed.
run_harness packages/apps/cli/src/commands/computer-lifecycle.test.ts
# `slay update` — global npm install detection + version bump. npm itself is a
# PATH-faked script (no native deps involved) => plain node.
run_harness packages/apps/cli/src/commands/update.test.ts
run_harness packages/apps/cli/src/commands/browser-screenshot.test.ts
# `slay computer mint --for` / `--ttl` cap against a fake hub (T-20). Pure Node.
run_harness packages/apps/cli/src/commands/computer-mint.test.ts
# `slay computer roots` edit rules (T-27: folder limits are set on the device). Pure.
run_harness packages/apps/cli/src/commands/computer-roots.test.ts
run_harness packages/apps/cli/src/local-hub.test.ts
run_harness packages/apps/cli/src/hub-config-relay.test.ts
# The region `slay` reads and writes `--until` times in (LC_ALL/LC_TIME, macOS region, LANG).
run_harness packages/apps/cli/src/system-locale.test.ts
# server_port non-clobber guard (pure; plans/sidecar-staleness.md P4)
run_harness packages/apps/hub/src/port-claim.test.ts
# Wave-3.5 remote-mcp-env provider (remote hub URL + scoped task token).
run_harness packages/apps/hub/src/remote-mcp-env-provider.test.ts
# Computer /computers URL derivation (public address → wss, loopback → ws).
run_harness packages/apps/hub/src/computer-tls-listener.test.ts
# The built hub behind a TLS front end: CLI, computer and tRPC websocket verify its
# CA-issued certificate with no pin; a cert swap drops nothing; an older pinned token
# still enrolls (T-21).
run_harness packages/apps/hub/src/tls-front-end.test.ts
# The hub's boot rules as a pure function — one case per refusal (B1-B5, B7-B11, B13, B14).
run_harness packages/apps/hub/src/boot-rules.test.ts
# Per-role hub.config.json/hub.state.json + computer.config.json (env>file>default,
# auto-gen secret, race-safe, legacy shared config.json fallback).
run_harness packages/shared/platform/src/hub-config-file.test.ts
run_harness packages/shared/platform/src/computer-config-file.test.ts
run_harness packages/apps/hub/src/standalone-config.test.ts
# getSupervisedRoot: channel-to-bucket folding (beta/unknown → stable, never a
# third bucket), SLAYZONE_ROOT composition.
run_harness packages/shared/platform/src/dirs.test.ts
# Interactive first-run setup (hub+computer): TTY/supervised/noninteractive gating,
# confirm-to-save, env seed, config.json merge (fake IO — no real TTY).
run_harness packages/shared/platform/src/config-prompt.test.ts
# CLI author context resolves from SLAYZONE_AGENT_ID (the injected var), not AGENT_MODE.
run_harness packages/apps/cli/src/commands/tasks/cli-author.test.ts
# `--until` reads typed times like the Snooze dialog (shared parseSnoozeText); past / no time refused.
run_harness packages/apps/cli/src/commands/tasks/snooze-until.test.ts
# `slay tasks artifacts download --type pdf|png|html` renders on the CLI's machine:
# browser discovery per OS, the Chrome for Testing install (fake fetch) + its zip
# reader, the missing-library hint, the export branching (all pure), then real
# renders in a locally installed Chrome (skipped when the machine has none).
run_harness packages/apps/cli/src/export/browser.test.ts
run_harness packages/apps/cli/src/export/cdp.test.ts
run_harness packages/apps/cli/src/export/export-csp.integration.test.ts
run_harness packages/apps/cli/src/export/cdp-protocol.test.ts
run_harness packages/apps/cli/src/export/browser-install.test.ts
run_harness packages/apps/cli/src/export/zip-extract.test.ts
run_harness packages/apps/cli/src/export/missing-libs.test.ts
run_harness packages/apps/cli/src/export/export-artifact.test.ts
run_harness packages/apps/cli/src/export/render.integration.test.ts
run_harness packages/apps/cli/src/export/render.test.ts
run_harness packages/apps/cli/src/export/signal-cleanup.test.ts
run_harness packages/apps/cli/src/export/screenshot-artifact.test.ts
run_harness packages/apps/cli/src/export/screenshot.integration.test.ts
run_harness packages/apps/cli/src/save-file.test.ts
# Artifacts data-root: SLAYZONE_ROOT-derived <ROOT>, flat (retired DB_DIR ignored).
run_harness packages/apps/api/src/http/rest-api/artifacts/data-root.test.ts
# Storage migration — DB/artifacts/recent-backups extract into <ROOT>/storage, idempotent, copy-verify-delete.
# Client-local settings store: corrupt-file handling, downgrade safety (unknown
# fields survive), and serialized read-modify-write.
run_harness packages/shared/platform/src/client-settings.test.ts
# The one-time move out of the shared DB. Copy-only, sentinel-gated, and it must
# REFUSE the sentinel when read-back fails — a wrong "done" is permanent.
run_harness packages/apps/app/src/main/client-settings-migration.test.ts
# Browser-panel session policy: what an untrusted caller's tab may request; local files only for local docs
run_harness packages/apps/app/src/main/browser-panel-policy.test.ts
# Passkeys: Touch ID only when signed with its keychain group; account choice answered; plists pinned
run_harness packages/apps/app/src/main/browser-webauthn.test.ts
# The panel page link bridge acts only on a real user act; system browser only from own tabs
run_harness packages/apps/app/src/main/panel-link-bridge.test.ts
run_harness packages/apps/app/src/main/browser-host-routing.test.ts
run_harness packages/apps/app/src/main/human-sign-in-context.test.ts
run_harness packages/apps/app/src/main/browser-registry.test.ts
run_harness packages/apps/app/src/main/browser-extension-host.test.ts
# Client host over IPC: sender check, allowlist, inputs, fan-out, update-status replay.
run_harness packages/apps/app/src/main/client-host-ipc.test.ts
run_harness packages/apps/app/src/main/oauth-loopback.test.ts
# Criterion 4: the same migration against a COPY of a real store. Opt-in — no-ops
# unless SLAYZONE_REAL_STORE_FIXTURE points at a real slayzone.sqlite. Asserts the
# ORIGINAL is byte-untouched, because a test that reads your live database is one
# bad line from repeating the storage-migration incident.
run_harness packages/apps/app/src/main/client-settings-migration.realstore.test.ts
run_harness packages/apps/app/src/main/document-link-bridge.test.ts
# slz-file:// previews: local paths off disk, hub/computer files fetched from their hub.
run_harness packages/apps/app/src/main/slz-file-handler.test.ts
# The desktop app's one Convex deployment (renderer + its hub): the build's URL, or the
# PLAYWRIGHT-only SLAYZONE_E2E_CONVEX_ADDRESS override (a bad value throws, never falls back).
run_harness packages/apps/app/src/main/convex-deployment.test.ts
# Schema-migration tests, relocated out of apps/app/src/main/db when the Electron
# host stopped opening the shared DB. They had NEVER been registered here, which
# is how six of the eleven rotted without anyone noticing: each rewound
# user_version and re-ran the whole tail, replaying forward-only DDL against a
# current schema — an operation production never performs. All eleven now build
# the DB at exactly version N-1 and apply migration N alone. Registered so they
# cannot rot again.
run_harness packages/shared/db-migrations/src/history-migration.test.ts
run_harness packages/shared/db-migrations/src/v140-task-state-migration.test.ts
run_harness packages/shared/db-migrations/src/v147-agent-sessions-migration.test.ts
# A v145 (v0.35.0) database with orphan rows must still migrate; and the whole chain
# v145 → latest must not lose a row in any table.
run_harness packages/shared/db-migrations/src/orphan-rows-migration.test.ts
run_harness packages/shared/db-migrations/src/v145-chain-conserves-rows.test.ts
run_harness packages/shared/db-migrations/src/agent-panel-rename-migration.test.ts
run_harness packages/shared/db-migrations/src/ai-config-raw-skill-migration.test.ts
run_harness packages/shared/db-migrations/src/ai-config-slug-migration.test.ts
run_harness packages/shared/db-migrations/src/codex-flags-migration.test.ts
run_harness packages/shared/db-migrations/src/schema-too-new.test.ts
# K4 (review regressions): migration versions unique + increasing; main's v194 → latest.
run_harness packages/shared/db-migrations/src/review-regressions-migrations.test.ts
# v51 on a v50 DB, with and without the column already present (drift).
run_harness packages/shared/db-migrations/src/worktree-source-branch-migration.test.ts
run_harness packages/domains/projects/src/server/status-normalization.test.ts
run_harness packages/shared/db-migrations/src/tag-color-dedup-migration.test.ts
# v169 project owner + per-user settings, on an empty and a populated v168 DB.
run_harness packages/shared/db-migrations/src/v169-ownership-migration.test.ts
run_harness packages/shared/db-migrations/src/v171-agent-startup-migration.test.ts
run_harness packages/shared/db-migrations/src/v172-chat-cli-snapshots-migration.test.ts
run_harness packages/shared/db-migrations/src/v173-claude-chat-mode-migration.test.ts
run_harness packages/shared/db-migrations/src/v175-conversation-handoff-fork-origins-migration.test.ts
run_harness packages/shared/db-migrations/src/v177-chat-composer-migration.test.ts
# v178 (Codex chat, X1): chat_cli_models — the models a chat CLI offers, per project + mode.
run_harness packages/shared/db-migrations/src/v178-chat-cli-models-migration.test.ts
# v179 (paged chat history, chat F): saved_at + timeline checkpoints/pages.
run_harness packages/shared/db-migrations/src/v179-chat-paged-history-migration.test.ts
run_harness packages/shared/db-migrations/src/v182-chat-attachment-messages-migration.test.ts
run_harness packages/shared/db-migrations/src/v185-codex-chat-mode-tags-migration.test.ts
run_harness packages/shared/db-migrations/src/v193-agent-sessions-conversation-index-migration.test.ts
# v192: terminal_modes → agents, *.terminal_mode → agent_id, default_terminal_mode → default_agent_id.
run_harness packages/shared/db-migrations/src/v192-agent-id-rename-migration.test.ts
# v199: content-erasure fences reinstalled (hub-backup pins writable); every task_id/tab_id table fenced.
run_harness packages/shared/db-migrations/src/v199-content-erasure-fences-migration.test.ts
# v201: sessions per terminal tab; backfill to the main tab + recovery work list.
run_harness packages/shared/db-migrations/src/v201-session-tab-scope-migration.test.ts
run_harness packages/shared/db-migrations/src/v200-chat-ownership-retirements-migration.test.ts
# v202: chat metadata receipts, store id on the cursor, unavailable-on-computer file marks.
run_harness packages/shared/db-migrations/src/v202-metadata-receipts-migration.test.ts
# v203: per-item fault ledger; frozen DDL = live ledger DDL; erased tasks gain no faults.
run_harness packages/shared/db-migrations/src/v203-item-faults-migration.test.ts
# v204: computer_data_handoff staging (computer-only data moves to its computer), fenced.
run_harness packages/shared/db-migrations/src/v204-computer-data-handoff-migration.test.ts
run_harness packages/shared/db-migrations/src/v205-chat-settings-on-computer-migration.test.ts
# v206: the agent-session ledger moves to the computer (robustness plan §9).
run_harness packages/shared/db-migrations/src/v206-session-ledger-to-computer-migration.test.ts
run_harness packages/shared/db-migrations/src/v207-prompts-turns-to-computer-migration.test.ts
run_harness packages/shared/db-migrations/src/v208-drop-provider-bindings-queue-routes-migration.test.ts
run_harness packages/shared/db-migrations/src/v209-usage-cursors-to-computer-migration.test.ts
run_harness packages/shared/db-migrations/src/v210-task-paths-to-computer-migration.test.ts
run_harness packages/shared/db-migrations/src/v211-drop-hub-task-paths-migration.test.ts
run_harness packages/shared/db-migrations/src/v214-task-path-handoff-repair-migration.test.ts
run_harness packages/shared/db-migrations/src/v215-computer-retirement-chains-reason-codes-migration.test.ts
run_harness packages/shared/db-migrations/src/v226-open-task-tabs-migration.test.ts
run_harness packages/shared/db-migrations/src/v228-push-devices-migration.test.ts
run_harness packages/shared/db-migrations/src/v230-push-device-style-migration.test.ts
run_harness packages/shared/db-migrations/src/v229-one-active-chat-per-tab-migration.test.ts
run_harness packages/shared/db-migrations/src/v227-sharing-members-only-migration.test.ts
# v231: panel model columns (tasks.panel_layout / panel_instance_state, task_templates.panel_layout), no backfill.
run_harness packages/shared/db-migrations/src/v231-panel-layout-migration.test.ts
run_harness packages/shared/db-migrations/src/v235-artifact-owners-migration.test.ts
# v241: task estimates (projects.estimate_scale, tasks.estimate), no backfill.
run_harness packages/shared/db-migrations/src/v241-task-estimates-migration.test.ts
# v261: task progress/size/turn-time estimates get clear names (data kept).
run_harness packages/shared/db-migrations/src/v261-task-estimate-names-migration.test.ts
run_harness packages/shared/db-migrations/src/v264-slay-mode-rename-migration.test.ts
run_harness packages/shared/db-migrations/src/v265-slack-migration.test.ts
run_harness packages/shared/db-migrations/src/v267-policy-lock-removal-migration.test.ts
run_harness packages/shared/db-migrations/src/v268-provider-archives-migration.test.ts
run_harness packages/domains/task/src/server/task-estimate-names.test.ts
# v242: tasks.duplicate_of_id (triage Mark duplicate), cleared when the original is purged.
run_harness packages/shared/db-migrations/src/v242-task-duplicate-of-migration.test.ts
# v243: tasks.needs_attention_at (Needs-you order + age), backfilled for flagged tasks.
run_harness packages/shared/db-migrations/src/v243-task-needs-attention-at-migration.test.ts
# v244: tasks.agent_state_at (when the main agent entered its state: a row's time).
run_harness packages/shared/db-migrations/src/v244-task-agent-state-at-migration.test.ts
# v247: tasks.acknowledged (Needs you → Idle), backfilled = NOT needs_attention.
run_harness packages/shared/db-migrations/src/v247-task-acknowledged-migration.test.ts
run_harness packages/shared/db-migrations/src/v212-project-folder-bound-computers-migration.test.ts
run_harness packages/shared/db-migrations/src/v213-drop-chat-session-tab-recovery-migration.test.ts
run_harness packages/apps/api/src/owner-policy-path-ratchet.test.ts
# Quit drains diagnostics (flush THEN close) inside a deadline.
run_harness packages/apps/app/src/main/lifecycle/quit-diagnostics.test.ts
# Quit WAITS for the local hub's and computer's reaps (fire-and-forget orphaned them), bounded.
run_harness packages/apps/app/src/main/lifecycle/quit-reap-child.test.ts
# No page can veto its unload (a veto silently cancelled the window close and the app quit).
run_harness packages/apps/app/src/main/lifecycle/unload-veto.test.ts
# The drain's re-quit runs in a later macrotask (an AppKit Cmd+Q lost the quit to the watchdog).
run_harness packages/apps/app/src/main/lifecycle/quit-sequence.test.ts
# Background update checks never leave a rejection unhandled (pilot: startup unhandled_rejection).
run_harness packages/apps/app/src/main/auto-updater.test.ts
run_harness packages/apps/app/src/main/mac-update-flow.test.ts
run_harness packages/apps/app/src/main/mac-bundle-move.test.ts
run_harness packages/apps/app/src/main/zone-github-provider.test.ts
run_harness packages/apps/app/src/main/client-save.test.ts
run_harness packages/apps/app/src/main/artifact-export.electron.test.ts
run_harness packages/apps/app/src/main/artifact-device-preview.electron.test.ts
# Browser panel extensions get chrome.gcm / chrome.instanceID (patched electron-chrome-extensions):
# disabled answers without a push backend, served + pushed with one (real Electron).
run_harness packages/apps/app/src/main/browser-extension-gcm.electron.test.ts
# How both supervisors kill their child: resolves only once it is gone, shared per process.
run_harness packages/apps/app/src/main/child-reaper.test.ts
# The packaged app forces NODE_ENV=production in its first import (dev/e2e keep theirs).
run_harness packages/apps/app/src/main/packaged-node-env.test.ts
run_harness packages/apps/app/src/main/storage-migration.test.ts
run_harness packages/apps/app/src/main/storage-migration-hardening.test.ts
# Channel-scoped migration — flat legacy ~/.slayzone → ~/.slayzone/<channel>/<hub|computer>,
# copy-only (regression guard: a failed copy must never touch the legacy source),
# computer slice is a per-host-file → shared-map TRANSFORM, not a directory copy.
run_harness packages/apps/app/src/main/channel-storage-migration.test.ts
# project-icons/ was in neither allow-list above: own sentinel (reaches users a beta
# already migrated), copy-only, non-fatal. The hub repoints the DB rows afterwards.
run_harness packages/apps/app/src/main/project-icons-migration.test.ts
# Main DB renamed slayzone.sqlite → slayzone.data.sqlite. The in-place rename helper
# (real better-sqlite3, rows living only in the WAL) and the app's whole first-launch
# sequence end to end — the latter pins that a beta hub root's live DB is adopted BEFORE
# the copy migrations can plant an older one at the new name.
run_harness packages/shared/platform/src/adopt-renamed-db.test.ts
run_harness packages/apps/app/src/main/data-paths.test.ts
# App icon badge: payload validation + per-platform apply (dock / overlay / count).
run_harness packages/apps/app/src/main/app-badge.test.ts
run_harness packages/domains/projects/src/server/project-icons-relocate.test.ts
# Hidden-window invariant under Playwright. Six call sites open-coded
# restore/show/focus with no PLAYWRIGHT gate, so an e2e spec hitting one stole
# the developer's focus for the rest of that worker's specs (worker-scoped app).
run_harness packages/apps/app/src/main/present-window.test.ts
# App windows show the app, never a website: external main-frame loads open in the browser.
run_harness packages/apps/app/src/main/app-window-navigation-guard.test.ts
# Remote hubs: the app document's /trpc sockets reach the hub with no Origin (native client).
run_harness packages/apps/app/src/main/hub-socket-origin.test.ts
# File-tree copy/paste of files: Electron 44's async clipboard, text/uri-list ⇄ native file refs.
run_harness packages/apps/app/src/main/clipboard-file-paths.test.ts
# Remembered dialog folder: Electron 43 opens a dialog without defaultPath in Downloads.
run_harness packages/apps/app/src/main/dialog-last-dir.test.ts
# Browser-panel extension import list: every Chromium profile, not just Default.
run_harness packages/apps/app/src/main/browser-extension-discovery.test.ts
# Chrome extension ID from manifest key (one copy per extension; Web Store wins).
run_harness packages/apps/app/src/main/extension-id.test.ts
run_harness packages/apps/app/src/main/web-store-crx.test.ts
run_harness packages/apps/app/src/main/verified-extension-store.test.ts
# Dev launcher (dev.mjs) ↔ main: relaunch exit code, shutdown grace > quit watchdog.
run_harness packages/apps/app/src/main/dev-launcher-contract.test.ts
# macOS update manifest: OS-minimum stamp (Electron 44 = macOS 13+) survives the arch merge.
run_harness scripts/release/update-manifest.test.mjs
run_harness scripts/release/mac-update-feeds.test.mjs
run_harness scripts/release/keep-mac-update-files.test.mjs
# Linux glibc-floor release gate (#165): ELF symbol-version parser + floor check.
run_harness scripts/release/check-glibc-floor.test.mjs
# Native-arch release gate: cross-built releases ship the TARGET arch's natives
# (node-datachannel's per-platform binary) — Mach-O/PE/ELF header reader + package check.
run_harness scripts/release/check-native-arch.test.mjs
# Dev passkeys signing: identity + bundle id from the profile; refuses a profile that can't sign
run_harness scripts/sign-dev-electron.test.mjs
# `pnpm lint:trpc-deps`: flags a useMutation() result object bare in a hook dep array
# (by `*Mutation` name and by binding, multi-line arrays included); quiet on stable forms.
run_harness scripts/check-trpc-stable-deps.test.mjs
# `pnpm lint:workspace-cycles`: a dependency edge inside a package cycle must be in the
# baseline, and a baseline edge no longer in a cycle must be removed (shrink-only).
run_harness scripts/check-workspace-cycles.test.mjs
# P3 guard: pass loops must be isolated (forEachIsolated / try-catch / `isolation: fatal — why`).
run_harness scripts/check-pass-isolation.test.mjs
# `pnpm lint:task-computer` (review 2 S5): a second copy of "which computer is this
# task's" (COALESCE of pin/holder + project default, or the TS ?? chain) fails.
run_harness scripts/check-task-computer-resolver.test.mjs
# `pnpm lint:date-format`: a user-facing date formatted in the runtime's default locale
# (toLocale*String, Intl date formats with no locale) or a date-fns English pattern fails;
# dates go through @slayzone/date-format, which follows the user's region.
run_harness scripts/check-date-format.test.mjs
# `pnpm lint:tsconfig-hermetic`: tsconfig include/files/references/paths/extends entries
# and typechecked sources' relative imports resolve inside the package or a workspace
# package it depends on (transitively).
run_harness scripts/check-tsconfig-hermetic.test.mjs
# `pnpm check:api-compat` (client ↔ hub API contract): base-release pick, contract
# parsing, the generated type comparison's verdict, and the policy over it.
run_harness scripts/api-compat/lib.test.mjs
# CI's Turborepo typecheck cache keeps only the current run's entries before it is saved.
run_harness scripts/ci/turbo-cache-prune.test.mjs
# Machine-wide CI lock around heavy local runs (`pnpm test:e2e`, `test:unit`), shared with
# madacademy ci/lock.sh: same queue/lock files, FIFO, stale cleanup, release on signals.
run_harness scripts/ci-lock.test.mjs
# iOS builds (`pnpm --filter @slayzone/mobile ios`, `ios:exec`) take that lock for the build
# only, at utility QoS; Metro runs outside it.
run_harness scripts/ios-build.test.mjs
# `pnpm test:e2e`'s load-gated shard pool: admission rule (cap, settle, CPU, memory),
# host memory readers, plan parsing, and the pool loop with an injected host.
run_harness packages/apps/app/e2e/shard-pool.test.mjs
# `pnpm lint:theme` (Tailwind sources): every class-bearing module a theme-css shell renders
# sits under an @source path, else its classes are never generated (MediaView bg-popover/90).
run_harness scripts/check-tailwind-sources.test.mjs
# `pnpm lint:theme` (lint-theme.sh): hardcoded color classes in renderer .tsx, and color
# literals in the mobile app outside src/theme.ts, fail; a missing search root fails closed.
run_harness scripts/lint-theme.test.mjs
# `/cap` bearer gate (web-access plan open question #5) — loopback alone must
# NOT get into the desktop's capabilityBridgeRouter; the WS upgrade itself must
# reject a missing/wrong/mismatched-length per-boot token.
run_harness packages/apps/app/src/main/desktop-bridge-server.test.ts
# The per-hub switches that replaced SLAYZONE_MODE: 0|1 only, defaults = the desktop app's hub.
run_harness packages/shared/platform/src/hub-switches.test.ts
# Env scope manifest + sanitizeSpawnEnv — spawn-boundary denylist (fail closed).
run_harness packages/shared/platform/src/env-manifest.test.ts
# Startup deadline shared by the computer and pty-manager: must read output that
# is already waiting before judging a session hung after an event-loop stall.
run_harness packages/shared/platform/src/startup-deadline.test.ts
# Event-loop stall detector: a frozen main thread is reported after it thaws,
# with the stacks / child processes / CPU split that name the cause.
run_harness packages/shared/platform/src/event-loop-stall.test.ts
# A computer's own main-thread stall, reported over its socket, becomes the hub diagnostic computer.event_loop_stall.
run_harness packages/apps/hub/src/computer-stall-consumer.test.ts
run_harness packages/apps/hub/src/tab-change-coalescer.test.ts
# Cursor-position/status query+response stripping — shared by pty-manager and the
# computer (spontaneous-/clear regression guard; scope must stay narrow).
run_harness packages/shared/platform/src/device-status-queries.test.ts
# hubUrlFromAddr — authority-only addresses + the scheme from the HOST (loopback → http/ws, else https/wss).
run_harness packages/shared/platform/src/hub-addr.test.ts
run_harness packages/shared/platform/src/browser-network.test.ts
run_harness packages/shared/platform/src/computer-path.test.ts
# Security audit events on stdout (T-03).
run_harness packages/shared/platform/src/security-log.test.ts
# Real client IP behind a trusted front end (T-22): the resolver, then the built hub.
run_harness packages/shared/platform/src/client-address.test.ts
run_harness packages/apps/hub/src/trusted-proxy.test.ts
# Switch refusals: one audit line + one error shape per refusal.
run_harness packages/shared/platform/src/hub-switch-refusal.test.ts
# The hub's own Convex deployment (T-99): address parsing, the desktop hand-over, and
# the gate that refuses a client-named Convex host; then end to end over tRPC with
# fetch stubbed — refused means nothing was sent.
run_harness packages/shared/platform/src/hub-convex.test.ts
run_harness packages/apps/hub/src/convex-sign-in.test.ts
# Sidecar socket path derives from SLAYZONE_ROOT (<ROOT>/run), override + length fallback.
run_harness packages/apps/hub/src/sidecar-socket-path.test.ts
# Wave-3.5 D5 computer restart-survival — stable port + local-computer dedup (count stays 1 across reboots).
run_harness packages/apps/hub/src/computer-restart-survival.test.ts
# Wave-3.5 loopback join-token mint route (main auto-enroll channel).
run_harness packages/apps/api/src/http/rest-api/computers/join-token.test.ts
# T-19: the REST computer roster is the caller's own (every one for an admin).
run_harness packages/apps/api/src/http/rest-api/computers/list.test.ts
run_harness packages/apps/api/src/http/rest-api/computers/direct-addresses.test.ts
# Loopback operator account routes (`slay hub users`). The routes never touch the DB
# (the hubUsers capability is stubbed).
run_harness packages/apps/api/src/http/rest-api/hub/users.test.ts
# Content erasure's own REST route (never break-glass's: O-6); GET reads, POST changes.
run_harness packages/apps/api/src/http/rest-api/hub/content-erasure.test.ts
run_harness packages/apps/api/src/http/rest-api/hub/web-login.test.ts
run_harness packages/apps/api/src/routers/integrations.test.ts
run_harness packages/domains/integrations/src/server/integrations-switch.test.ts
run_harness packages/domains/integrations/src/server/push-on-edit.test.ts
run_harness packages/domains/worktrees/src/server/worktrees-router.test.ts
run_harness packages/domains/worktrees/src/server/completion-links.test.ts
run_harness packages/domains/worktrees/src/server/worktree-loss.test.ts
run_harness packages/domains/worktrees/src/server/git-ops.test.ts
run_harness packages/domains/worktrees/src/server/git-command.test.ts
# The first hub git spawn probes the login-shell PATH without blocking the event loop.
run_harness packages/domains/worktrees/src/server/exec-async-login-path.test.ts
run_harness packages/domains/worktrees/src/server/git-op-routing.test.ts
run_harness packages/domains/worktrees/src/server/git-op-timeouts.test.ts
run_harness packages/domains/worktrees/src/server/carry-commit.test.ts
run_harness packages/domains/worktrees/src/server/git-op-path-target.test.ts
run_harness packages/domains/worktrees/src/server/repo-discovery-root.test.ts
run_harness packages/domains/worktrees/src/server/panel-reads.test.ts
run_harness packages/domains/worktrees/src/server/panel-reads-routing.test.ts
run_harness packages/domains/worktrees/src/server/git-watch-routing.test.ts
run_harness packages/domains/worktrees/src/server/merge-ai-routing.test.ts
run_harness packages/domains/worktrees/src/server/ignored-index.test.ts
run_harness packages/domains/worktrees/src/server/ignored-trees.test.ts
run_harness packages/domains/worktrees/src/server/ignored-tree-routing.test.ts
run_harness packages/domains/worktrees/src/server/paged-diffs.test.ts
run_harness packages/domains/worktrees/src/server/spool-command.test.ts
run_harness packages/domains/worktrees/src/server/git-text-routing.test.ts
run_harness packages/domains/worktrees/src/server/output-tail.test.ts
run_harness packages/domains/worktrees/src/server/commits-pages.test.ts
run_harness packages/domains/worktrees/src/server/fork-graph-routing.test.ts
# The review inbox (phase 1): sections and tabs, gh search parsing + 60 s cache, repo →
# project and task links, and the client's PR → project/task/section derivation.
run_harness packages/domains/worktrees/src/shared/review-prs.test.ts
run_harness packages/domains/worktrees/src/server/review-prs-gh.test.ts
run_harness packages/domains/worktrees/src/server/review-links.test.ts
run_harness packages/domains/worktrees/src/client/reviews/review-rows.test.ts
# Phase 2, the Pull requests panel: its status words and its list / tab / J-K model.
run_harness packages/domains/worktrees/src/client/reviews/review-status.test.ts
run_harness packages/domains/worktrees/src/client/reviews/review-panel-model.test.ts
# The Reviews space block's status word, and opening the Pull requests view at a PR.
run_harness packages/domains/worktrees/src/shared/review-reason.test.ts
run_harness packages/domains/worktrees/src/client/reviews/open-view.test.ts
run_harness packages/domains/worktrees/src/client/reviews/review-notices.test.ts
# agent-turns suite: async-DB rot fixed (awaits added; snapshotWorktree return adapted
# to {snapshotSha,headSha}). A broken suite counts as FAIL; a known-red one is
# skip_suite'd with a reason.
run_harness packages/domains/agent-turns/src/server/git-snapshot.test.ts
run_harness packages/domains/agent-turns/src/server/turn-tracker.test.ts
run_harness packages/domains/agent-turns/src/server/turn-recording.test.ts
run_harness packages/domains/agent-turns/src/server/agent-turns-router.test.ts
run_harness packages/domains/agent-turns/src/server/turn-git-routing.test.ts
run_harness packages/domains/agent-turns/src/server/workspace-capture.test.ts
run_harness packages/domains/agent-turns/src/server/workspace-tree.test.ts
run_harness packages/domains/terminal/src/server/chat-router.test.ts
run_harness packages/domains/terminal/src/server/chat-threads-store.test.ts
# pty.onData's server-side sessionIds filter — the web-bandwidth fix (§2.6).
run_harness packages/domains/terminal/src/server/pty-router.test.ts
# A watch of every session (pty.onData without sessionIds) is reported while it lasts.
run_harness packages/domains/terminal/src/server/runtime/pty-watch-all.test.ts
# Transport routers P13 — task + template + artifacts (createCaller contract tests)
run_harness packages/apps/api/src/routers/task.test.ts
# Moving tasks to another project: subtree, detach, tags, re-home; update/updateMany delegate to it.
run_harness packages/apps/api/src/routers/task-move-to-project.test.ts
run_harness packages/apps/api/src/routers/task-duplicate.test.ts
# Moving tasks to another hub (source side): journal steps, pause/resume/fail/cancel, the write lock, redirects.
run_harness packages/apps/api/src/routers/task-moves.test.ts
run_harness packages/domains/task/src/server/copy-snapshot-files.test.ts
# Moving tasks between two hubs end to end: rows with ids, hidden until commit, release, and back.
run_harness packages/apps/api/src/routers/task-moves-two-hubs.test.ts
# Moving a whole project between two hubs: its own rows, settings and icon with ids,
# hidden/locked while moving, cancel, move back, empty project, refusals.
run_harness packages/apps/api/src/routers/project-moves-two-hubs.test.ts
# Every table holding project or task rows is carried by a move or left behind on purpose.
run_harness packages/apps/api/src/routers/move-tables-classified.test.ts
# Order/blocker, tag and artifact writes signal notify.onTasksChanged naming their tasks
# (they emitted nothing, so other clients never saw them live); a burst stays merged.
run_harness packages/apps/api/src/routers/task-change-signals.test.ts
run_harness packages/apps/api/src/routers/template.test.ts
run_harness packages/domains/task-artifacts/src/server/artifacts-router.test.ts
# Cross-domain: task+tags+history activity-event recording + cursor pagination.
run_harness packages/apps/api/src/routers/history.test.ts
# history.listForTask answers an app only the event kinds it can draw (`kinds`; an older
# app, which throws on an unknown kind, gets LEGACY_ACTIVITY_EVENT_KINDS).
run_harness packages/domains/history/src/server/history-router.test.ts
run_harness packages/domains/history/src/server/slay-mode-router.test.ts
# Browser relay: which client owns a task's tabs + slay browser request/reply — no DB
run_harness packages/domains/task-browser/src/server/browser-relay.test.ts
run_harness packages/domains/task-browser/src/shared/browser-partition.test.ts
run_harness packages/domains/task-browser/src/server/relay-router.test.ts
# slay browser screenshot: PNG bytes to the requester, nothing written on the hub
run_harness packages/apps/api/src/http/rest-api/browser/screenshot.test.ts
run_harness packages/apps/api/src/http/rest-api/browser/browser-routes.test.ts
# slay browser open-panel / new-tab events reach only the requesting user's clients
run_harness packages/shared/host-capabilities/src/server/menu-router.test.ts
# No renderer listens to a hub for a client-local menu event (source scan).
run_harness packages/shared/host-capabilities/src/server/client-events-not-from-hub.test.ts
run_harness packages/domains/automations/src/shared/templates.test.ts
run_harness packages/domains/automations/src/shared/types.test.ts
run_harness packages/domains/automations/src/shared/recurrence.test.ts
run_harness packages/domains/automations/src/server/recurring-runs.test.ts
run_harness packages/domains/automations/src/shared/ai.test.ts
run_harness packages/domains/automations/src/server/automations-router.test.ts
run_harness packages/domains/automations/src/server/engine.test.ts
run_harness packages/domains/automations/src/server/engine-routing.test.ts
run_harness packages/domains/test-panel/src/server/scan-routing.test.ts
run_harness packages/domains/usage-analytics/src/server/usage-routing.test.ts
run_harness packages/domains/usage-analytics/src/server/collector.test.ts
run_harness packages/domains/usage-analytics/src/server/parser-ids.test.ts
run_harness packages/domains/usage-analytics/src/server/codex-usage-attribution.test.ts
run_harness packages/domains/usage-analytics/src/server/parsers/antigravity.test.ts
run_harness packages/apps/api/src/http/rest-api/pty/follow.test.ts
# Sessions a previous hub run left running: listed with the reason, attached again or stopped.
run_harness packages/apps/api/src/http/rest-api/pty/unattached.test.ts
run_harness packages/domains/automations/src/server/engine-switch.test.ts

# Terminal — SGR stripping + WebGL renderer lifecycle
run_harness packages/domains/terminal/src/server/filter-buffer-data.test.ts
run_harness packages/domains/terminal/src/server/stdin-input.test.ts
run_harness packages/domains/terminal/src/server/pty-input.test.ts
# Numbered keystrokes: hub reorder buffer + simulated-RTT latency (pty-write-order).
run_harness packages/domains/terminal/src/server/pty-write-order.test.ts
run_harness packages/domains/terminal/src/server/pty-write-latency.test.ts
# Wave-3 remote-computer per-PTY env (loopback vs hub URL + scoped token).
run_harness packages/domains/terminal/src/server/mcp-env.test.ts
run_harness packages/domains/terminal/src/client/webgl-loader.test.ts
# Terminal — downgrade guard: the pinned @xterm/addon-webgl build must carry the
# shared-texture-atlas fix (#6042/#6055). Without it, correcting the atlas on one
# pane scrambles every pane sharing it (CharAtlasCache is module-level).
run_harness packages/domains/terminal/src/client/xterm-atlas-fix.test.ts
# Terminal — the pinned xterm build must carry the ESC[3J fix (#6081): erasing the
# scrollback a user scrolled into releases the viewport to follow output again.
run_harness packages/domains/terminal/src/client/xterm-ed3-scrollback.test.ts
# Terminal — scramble detection signals + paint throttle. Both suites existed and
# passed but were never registered here, so nothing ran them.
run_harness packages/domains/terminal/src/client/scramble-detector.test.ts
run_harness packages/domains/terminal/src/client/paint-throttle.test.ts
run_harness packages/domains/terminal/src/client/direct-pty.test.ts
run_harness packages/domains/terminal/src/client/pty-delivery.test.ts
run_harness packages/domains/terminal/src/client/pty-write-failure.test.ts
run_harness packages/domains/terminal/src/client/relay-subscription.test.ts
run_harness packages/domains/terminal/src/client/chat-direct.test.ts
run_harness packages/domains/terminal/src/client/terminal-identity.test.ts
# Terminal — xterm's scroll range re-synced to its renderer's size after a hidden resize.
run_harness packages/domains/terminal/src/client/viewport-resync.test.ts
# Terminal — boot renderer economy: WebGL only for on-screen terminals under an MRU
# budget, parked (no DOM-renderer stylesheet) otherwise; plus the hidden-terminal
# init queue and the one-round-trip pty.attach (with fallback for older servers).
run_harness packages/domains/terminal/src/client/webgl-budget.test.ts
run_harness packages/domains/terminal/src/client/terminal-init-scheduler.test.ts
run_harness packages/domains/terminal/src/client/open-trace.test.ts
run_harness packages/domains/terminal/src/client/input-gate.test.ts
run_harness packages/domains/terminal/src/client/hibernated-sessions-source.test.ts
run_harness packages/domains/terminal/src/client/early-input.test.ts
# Stuck-'starting' watchdog: waits on a session the backend still holds as starting
# (queued for an agent-start slot) instead of showing it dead.
run_harness packages/domains/terminal/src/client/starting-watchdog.test.ts
# Dead-session overlay text: the exit reason, not a bare (possibly hub-made) code.
run_harness packages/domains/terminal/src/client/exit-description.test.ts
# macOS Option key: Meta vs composed character per keystroke (issue #103 — Option+2
# must type @ on Swedish), checked against measured layouts, not hand-typed ones.
run_harness packages/domains/terminal/src/client/option-as-meta.test.ts
# Terminal — CPR suppression at the parser. Guards the modified-F3 regression: a
# reply and a Shift/Ctrl/Alt+F3 keystroke are byte-identical, so the reply must
# never be generated rather than filtered afterwards. Uses @xterm/headless.
run_harness packages/domains/terminal/src/client/suppress-device-status.test.ts
# Terminal — pty ring buffer (hub + computer): replay prelude, verbatim backfill.
run_harness packages/domains/terminal/src/server/ring-buffer.test.ts
run_harness packages/domains/terminal/src/server/ring-buffer-backfill.test.ts
# Terminal — lean pty-detection entry the computer bundles: no hub/app tree reachable.
run_harness packages/domains/terminal/src/server/pty-detection.test.ts
# Terminal — detection over raw pty output (activity/error/prompt/title/dev URL/conv id).
run_harness packages/domains/terminal/src/server/pty-output-detector.test.ts
# Terminal — server answers to timing-critical queries (CPR/DA/DSR/OSC), the
# bounded partial-sequence hold, and the OSC catch-all's title exclusion.
run_harness packages/domains/terminal/src/server/sync-query-response.test.ts
# Terminal — state-dependent query replies (CPR, DECRQM, ...) answered from a headless
# server-side screen mirror, in stream order with the stateless replies. Uses @xterm/headless.
run_harness packages/domains/terminal/src/server/terminal-reply-mirror.test.ts
# Terminal — the graphemes addon loads on plain Node whatever the Buffer pool offset
# (patched decoder; a standalone computer froze at boot without it).
run_harness packages/domains/terminal/src/server/graphemes-addon-load.test.ts
# Diagnostics — payload blob offload. Screenshots were silently truncated to 4096
# chars by the redactor, making every recorded scramble event unprovable.
run_harness packages/domains/diagnostics/src/server/payload-blobs.test.ts
# Diagnostics — blob retention. Offloading to disk means row deletion reclaims
# nothing, so blobs need their own age + size bound or they grow forever.
run_harness packages/domains/diagnostics/src/server/blob-retention.test.ts
# Diagnostics — the blob dir is bound by each host, never resolved from ambient env.
# The old lazy require('@slayzone/platform') failed in Electron main every tick.
run_harness packages/domains/diagnostics/src/server/blob-dir.test.ts
# Diagnostics — event-row retention (better-sqlite3). Was
# never registered, which hid every assertion silently reading `undefined` from an
# un-awaited async call.
run_harness packages/domains/diagnostics/src/server/retention.test.ts
# Diagnostics — config push to the desktop. Two processes record into the SAME
# machine-local diagnostics DB from separate config copies; the Settings UI writes
# only the hub's, so without this seam the desktop keeps recording after the user
# turns diagnostics off.
run_harness packages/domains/diagnostics/src/server/config-push.test.ts

# Terminal — state machine + hook-driven input-flip gate (stuck-running-after-/status)
run_harness packages/domains/terminal/src/server/state-machine.test.ts
# Terminal — claude agent TREE ladder: a background subagent must never overwrite
# "the main agent is waiting for your answer" (spinner lied for 37 min).
run_harness packages/domains/terminal/src/server/agent-tree.test.ts
# Terminal — renderer state store reconcile/self-heal. Was never registered here,
# so its 22 assertions only ran if someone happened to invoke the file by hand.
run_harness packages/domains/terminal/src/client/useTerminalStateStore.test.ts
run_harness packages/domains/terminal/src/client/terminal-state-wiring.test.ts
run_harness packages/domains/terminal/src/client/terminal-state-reducer.test.ts
run_harness packages/domains/terminal/src/client/terminal-state-labels.test.ts
# Terminal — idle-close engagement (browser/other-panel interaction keeps agent warm)
run_harness packages/domains/terminal/src/server/engagement.test.ts
run_harness packages/domains/terminal/src/server/session-error-gate.test.ts
# Terminal — PTY exit handling: shell-fallback decision + the computer-routed
# recovery-shell adoption guard (was never registered here, so it never ran).
run_harness packages/domains/terminal/src/server/pty-exit-strategy.test.ts
# Terminal — fresh-vs-resume decision (restart-clobber invariant: known id ⇒ resume)
run_harness packages/domains/terminal/src/server/spawn-conversation.test.ts
run_harness packages/domains/terminal/src/server/claude-transcripts.test.ts
run_harness packages/domains/terminal/src/server/ccs-instances.test.ts
run_harness packages/domains/terminal/src/server/runtime/claude-transcript-locator.test.ts
run_harness packages/domains/terminal/src/server/adapters/claude-adapter.test.ts
run_harness packages/domains/terminal/src/server/adapters/antigravity-adapter.test.ts
run_harness packages/domains/terminal/src/server/adapters/hook-driven-modes.test.ts
run_harness packages/domains/terminal/src/server/ccs-agents.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-store-ccs-sync.test.ts

# Terminal — Codex Chat (codex-chat mode) driver + transport + adapter
run_harness packages/domains/terminal/src/server/agents/codex/codex-app-server-client.test.ts
run_harness packages/domains/terminal/src/server/agents/codex/codex-chat-session.test.ts
# Codex server→client requests: approvals, questions, permissions, MCP input, withdrawals (X1).
run_harness packages/domains/terminal/src/server/agents/codex/codex-server-requests.test.ts
# Codex turn data: CLI version, model/list, model + effort per turn, readable errors, live command output, context usage (X1).
run_harness packages/domains/terminal/src/server/agents/codex/codex-driver-turns.test.ts
# Codex sub-agents (multi_agent): child threads → nested sub-agent rows, Stop stops them (recorded runs).
run_harness packages/domains/terminal/src/server/agents/codex/codex-sub-agents.test.ts
# The Codex driver against the fake app-server as a child process + its open bugs (expectKnownBug).
run_harness packages/domains/terminal/src/server/agents/codex/codex-chat-session.fake.test.ts
# Codex protocol drift check: driver vs the pinned CLI's protocol surface + recorded runs.
run_harness packages/domains/terminal/src/server/agents/codex/codex-protocol-drift.test.ts
# Terminal — Antigravity Chat (antigravity-chat mode) ACP driver + drift guard
run_harness packages/domains/terminal/src/server/agents/antigravity/acp-client.test.ts
run_harness packages/domains/terminal/src/server/agents/antigravity/acp-protocol.test.ts
run_harness packages/domains/terminal/src/server/agents/antigravity/acp-content.test.ts
run_harness packages/domains/terminal/src/server/agents/antigravity/antigravity-chat-session.test.ts
run_harness packages/domains/terminal/src/server/agents/antigravity/antigravity-protocol-drift.test.ts
run_harness packages/domains/terminal/src/server/agents/registry-ccs.test.ts
run_harness packages/domains/terminal/src/server/adapters/codex-adapter.test.ts

# Terminal — chat transport manager (session lifecycle + liveness watchdog)
run_harness packages/domains/terminal/src/server/runtime/chat-transport-manager.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-hibernate.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-folder-move.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-folder-move.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-instance.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-queue-instance.test.ts
run_harness packages/domains/chat-runtime/src/server/transfers.test.ts
run_harness packages/domains/chat-runtime/src/server/session-moves.test.ts
# A move's export streamed from a read snapshot, byte-identical (FU4).
run_harness packages/domains/chat-runtime/src/server/session-move-export.test.ts
run_harness packages/domains/chat-runtime/src/server/pinned-messages.test.ts
run_harness packages/domains/chat-runtime/src/server/thread-close.test.ts
run_harness packages/domains/chat-runtime/src/server/retention.test.ts
# P3: one bad item never stops a computer pass (task cleanup, archive erasure, retention…).
run_harness packages/domains/chat-runtime/src/server/item-isolation.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-availability.test.ts
run_harness packages/domains/chat-runtime/src/server/migration.test.ts
run_harness packages/domains/chat-runtime/src/server/legacy-source.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-relay.test.ts
# Hub ↔ computer history reads are bounded pages (whole reads assembled from them); an
# older computer without `chatHistoryPages` gets the whole read it knows, as one last page.
run_harness packages/domains/chat-runtime/src/server/hub-relay-history-pages.test.ts
# Chat robustness 2026-11-09: retirements, provider-switch supersession, consistency rules.
run_harness packages/domains/chat-runtime/src/server/hub-retirements.test.ts
run_harness packages/domains/chat-runtime/src/server/task-data.test.ts
# The agent-session ledger on the computer (§9): per-tab scope, resets/deletions
# as delivered intents, one task per provider session, the spawn lifecycle.
run_harness packages/domains/chat-runtime/src/server/session-ledger.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-mode.test.ts
# T-100: a personal workspace's computer is only tracked, never handed the creator's rows.
run_harness packages/domains/chat-runtime/src/server/hub-session-ledger-personal.test.ts
run_harness packages/domains/chat-runtime/src/server/agent-turns.test.ts
run_harness packages/domains/chat-runtime/src/server/prompts.test.ts
run_harness packages/domains/chat-runtime/src/server/event-markers.test.ts
run_harness packages/domains/chat-runtime/src/server/event-marker-backfill.test.ts
run_harness packages/domains/chat-runtime/src/server/task-paths.test.ts
# Hub hand-off kinds on the computer: task-conversation, legacy-conversation-history, chat-settings (S6).
run_harness packages/domains/chat-runtime/src/server/handoff-imports.test.ts
run_harness packages/domains/chat-runtime/src/server/usage-cursors.test.ts
run_harness packages/domains/chat-runtime/src/server/conversation-heal.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-consistency-handoff.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-consistency-task-paths.test.ts
run_harness packages/domains/chat-runtime/src/server/legacy-tables.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-consistency-chat-settings.test.ts
run_harness packages/domains/chat-runtime/src/server/provider-settings-authority.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-provider-transition.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-consistency.test.ts
# §5: metadata stamps never trusted as proof (rollback → re-read; receipts; store id).
run_harness packages/domains/chat-runtime/src/server/hub-metadata-rollback.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-history-progress.test.ts
run_harness packages/apps/hub/src/chat-compaction.test.ts
run_harness packages/apps/hub/src/chat-diagnostics.test.ts
run_harness packages/apps/hub/src/computer-chat-maintenance.test.ts
run_harness packages/apps/hub/src/computer-artifacts.test.ts
run_harness packages/apps/hub/src/computer-artifacts-ranges.test.ts
run_harness packages/apps/hub/src/computer-chat-ranges.test.ts
run_harness packages/apps/hub/src/computer-uploads.test.ts
run_harness packages/apps/hub/src/computer-uploads-pipeline.test.ts
# Decision 4: files a restored computer no longer holds stay listed as unavailable.
run_harness packages/apps/hub/src/computer-artifacts-unavailable.test.ts
run_harness packages/apps/hub/src/computer-folder-deletion.test.ts
run_harness packages/domains/chat-runtime/src/server/artifacts.test.ts
run_harness packages/domains/task-artifacts/src/server/standalone.test.ts
run_harness packages/apps/hub/src/computer-chat.test.ts
# Chat controls must name the task they act on (owner scope stamped by the hub).
run_harness packages/apps/hub/src/chat-control-authority.test.ts
# Idle-close: a hub hibernates chats idle past the deadline on their computers.
run_harness packages/apps/hub/src/chat-idle-close.test.ts
# Voice: API keys stored in the app, cloud TTS, and the conversation loop's pure parts.
run_harness packages/apps/app/src/main/voice-keys.test.ts
run_harness packages/domains/voice/src/shared/cloud-tts.test.ts
run_harness packages/domains/voice/src/shared/model-manager.test.ts
run_harness packages/domains/voice/src/engine/model-installer.test.ts
run_harness packages/domains/voice/src/shared/silero-vad.test.ts
run_harness packages/domains/voice/src/shared/engine-session.test.ts
run_harness packages/domains/voice/src/shared/sentence-chunker.test.ts
run_harness packages/domains/voice/src/shared/turn-detector.test.ts
run_harness packages/domains/voice/src/shared/voice-loop.test.ts
run_harness packages/apps/hub/src/store-rollback-recovery.test.ts
run_harness packages/domains/terminal-contracts/src/agent-hook.test.ts
run_harness packages/domains/terminal-contracts/src/session-blocker.test.ts
run_harness packages/domains/terminal-contracts/src/ccs-chat-modes.test.ts
# Background work beside the main agent: the row marker's count (dev servers not counted) + tooltip.
run_harness packages/domains/terminal-contracts/src/background-work.test.ts
run_harness packages/domains/chat-runtime/src/server/backups.test.ts
run_harness packages/domains/chat-runtime/src/server/archive-privacy.test.ts
run_harness packages/domains/chat-runtime/src/server/byte-ranges.test.ts
run_harness packages/domains/chat-runtime/src/server/upload-staging.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-lifecycle.test.ts
# §5: lifecycle revisions never trusted as proof (rebase, inventory, idempotent erasure).
run_harness packages/domains/chat-runtime/src/server/hub-lifecycle-rebase.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-recovery.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-folders.test.ts
run_harness packages/domains/chat-runtime/src/server/storage.test.ts
run_harness packages/domains/chat-runtime/src/server/timeline-records.test.ts
run_harness packages/domains/chat-runtime/src/server/timeline-storage-bounded.test.ts
run_harness packages/domains/chat-runtime/src/server/__perf__/chat-open-budget.test.ts
run_harness packages/domains/chat-runtime/src/server/chat-db-swap.test.ts
run_harness packages/domains/chat-runtime/src/server/chat-durability.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-fence.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-owner.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-copy-broker.test.ts
run_harness packages/domains/chat-runtime/src/server/checkpointer.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-compaction.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-compaction-crash.test.ts
run_harness packages/domains/chat-runtime/src/server/computer-runtime.test.ts
run_harness packages/domains/chat-runtime/src/server/computer-online-runtime.test.ts
run_harness packages/domains/chat-runtime/src/server/control-preparation-lifetime.test.ts
run_harness packages/domains/chat-runtime/src/server/computer-online-startup.test.ts
run_harness packages/domains/chat-runtime/src/server/artifact-publication.test.ts
run_harness packages/domains/chat-runtime/src/server/attachments.test.ts
# Event blobs: tool-result base64 moved to the blob store, pinned, GC/retention/erasure/backups.
run_harness packages/domains/chat-runtime/src/server/event-blobs.test.ts
# Backfill of pre-v13 inline rows: verified in-place rewrite, slices, resume, backup/erasure/retention exclusion.
run_harness packages/domains/chat-runtime/src/server/chat-blob-backfill.test.ts
# Timeline records: no page loaded to drop/list/search; drops in byte-bounded steps (FU4).
run_harness packages/domains/chat-runtime/src/server/timeline-records.test.ts
# Migration, recovery and failure-atomicity regressions from the storage audits.
run_harness packages/apps/hub/src/computer-chat-stability-audit.test.ts
run_harness packages/apps/hub/src/artifacts-second-pass.test.ts
run_harness packages/apps/hub/src/runtime-second-pass.test.ts
run_harness packages/apps/hub/src/artifact-api-third-pass.test.ts
run_harness packages/apps/hub/src/remote-third-pass.test.ts
# Alone (run_harness_solo): the ACTUAL historical supervisor rolls a busy host through
# an upgrade, three computer boots in a row inside 15 s windows; next to the other suites
# it passed at load ~100 and failed at ~215 (reproduced with CPU burners alone).
run_harness_solo packages/apps/hub/src/historical-supervisor.test.ts
run_harness packages/apps/hub/src/historical-chat-migration.test.ts
# Optional private snapshots are supplied explicitly; default runs never read live state.
run_harness packages/apps/hub/src/real-corpus-stability-audit.test.ts
run_harness packages/apps/hub/src/real-metadata-stability-audit.test.ts
run_harness packages/apps/hub/src/production-copy-migration.audit.test.ts
run_harness packages/apps/hub/src/storage-stability-audit.test.ts
run_harness packages/apps/hub/src/migration-stability-audit.test.ts
run_harness packages/apps/hub/src/lifecycle-stability-audit.test.ts
run_harness packages/apps/hub/src/recovery-second-pass.test.ts
run_harness packages/apps/hub/src/computer-chat-isolation.test.ts
# One bad conversation/task fails alone during computer recovery; restart soak.
run_harness packages/apps/hub/src/computer-recovery-isolation.test.ts
run_harness packages/apps/hub/src/chat-restart-soak.test.ts
run_harness packages/apps/hub/src/shared-session-ownership.test.ts
run_harness packages/apps/hub/src/shared-session-repair.test.ts
# One-time recovery of secondary-tab sessions after v201 (incident fixture: deploy → bf71421e).
run_harness packages/apps/hub/src/session-tab-recovery.test.ts
run_harness packages/apps/hub/src/scratch-agent-stop.test.ts
# Consistency rules for per-tab terminal sessions (v201).
run_harness packages/domains/chat-runtime/src/server/hub-consistency-sessions.test.ts
# Consistency rules for §5 (metadata cursor, file/queue drift, lifecycle divergence).
run_harness packages/domains/chat-runtime/src/server/hub-consistency-versions.test.ts
run_harness packages/apps/hub/src/computer-chat-live-task-fallback.test.ts
run_harness packages/domains/chat-runtime/src/server/durability-second-pass.test.ts
run_harness packages/apps/hub/src/content-third-pass.test.ts
run_harness packages/domains/chat-runtime/src/server/storage-recovery-fixes.test.ts
run_harness packages/domains/chat-runtime/src/server/artifact-backup.test.ts
run_harness packages/domains/chat-runtime/src/server/windows-fsync.test.ts
run_harness packages/domains/chat-runtime/src/server/attachment-pin-review.test.ts
run_harness packages/domains/chat-runtime/src/server/migration-attachment-pins.test.ts
run_harness packages/domains/chat-runtime/src/server/queue-admission.test.ts
run_harness packages/domains/chat-runtime/src/server/hub-ownership.test.ts
# Migration interruption, provider rebinding, durable submissions and cleanup regressions.
run_harness packages/apps/hub/src/review-integration-upgrade.test.ts
run_harness packages/apps/hub/src/review-released-chat-upgrade.test.ts
run_harness packages/apps/hub/src/review-migration-state.test.ts
run_harness packages/apps/hub/src/migration-task-authority.test.ts
run_harness packages/domains/chat-runtime/src/server/review-storage-durability.test.ts
run_harness packages/domains/chat-runtime/src/server/review-provider-transition-storage.test.ts
run_harness packages/domains/chat-runtime/src/server/review-superseded-transfer.test.ts
run_harness packages/apps/hub/src/provider-transition.test.ts
run_harness packages/domains/chat-runtime/src/server/legacy-session-authority.test.ts
run_harness packages/domains/chat-runtime/src/server/queue-message-identities.test.ts
run_harness packages/domains/chat-runtime/src/server/tab-state-ownership.test.ts
run_harness packages/domains/task-terminals/src/client/chat/queued-submissions.test.ts
run_harness packages/domains/task-terminals/src/client/chat/chat-type-scale.test.ts
run_harness packages/domains/task-terminals/src/client/chat/relative-time.test.ts
run_vitest_files 'chat: turn artifact cards' packages/domains/task-terminals/src/client/chat/artifacts/TurnArtifacts.test.tsx
run_vitest_files 'agent header: pinned items + menu' packages/domains/task-terminals/src/client/agent-header.test.tsx
run_harness packages/domains/chat-runtime/src/shared/protocol.test.ts
run_harness packages/apps/computer/src/handlers/chat-runtime.test.ts
run_harness packages/apps/computer/src/handlers/chat-durable-ack.test.ts
# Codex chat through the transport: minted thread ids, resume failures, Stop, approvals (X1).
run_harness packages/domains/terminal/src/server/runtime/chat-transport-codex.test.ts
# Antigravity chat through the transport: minted session ids, streaming, tools, approvals, /btw.
run_harness packages/domains/terminal/src/server/runtime/chat-transport-antigravity.test.ts
# Which of a task's agents are mid-reply: the CLI completion guard.
run_harness packages/domains/terminal/src/server/task-agent-activity.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-robustness.test.ts
# Spawn CLI-version hint (summarized thinking) + command tasks through the transport (chat plan 3.2 / 3.9).
run_harness packages/domains/terminal/src/server/runtime/chat-transport-command-tasks.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-chaos.test.ts
run_harness packages/domains/terminal/src/server/chat-events-store.test.ts
run_harness packages/domains/terminal/src/server/chat-tab-state-store.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-event-splitter.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-resume-guard.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-watchdog.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-outbox.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-stop.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-steer.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-turn-status.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-rewind.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-switch.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-fork.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-agent-turn.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-lifecycle-contract.test.ts
run_harness packages/domains/terminal/src/shared/chat-lifecycle.test.ts
run_harness packages/domains/terminal/src/shared/chat-stream-position.test.ts
run_harness packages/domains/terminal/src/shared/turn-artifacts.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-lifecycle-shadow.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-lifecycle-strict.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-lifecycle-fuzz.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-background-work.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-waiting.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-waiting.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-transport-history.test.ts
run_harness packages/domains/terminal/src/server/runtime/cli-version.test.ts

# Terminal — warm-process pool (per-project gate + adopt-match). Strict+electron:
# pty-manager pulls in `electron`; a fake spawnShell is injected so no real shells spawn.
run_harness packages/domains/terminal/src/server/runtime/warm-process-manager.test.ts
# Terminal — createPty warm-shell adoption branch (fake pty/win/db, no real spawn).
run_harness packages/domains/terminal/src/server/runtime/adopt-pty.test.ts
# exists/write/start must not treat an exited session in its ~100ms drain window
# as live (a Retry raced it; writes landed in the dead pty).
run_harness packages/domains/terminal/src/server/runtime/pty-live.test.ts
# The hub mirrors owner-detected pty output (signals) instead of parsing it.
run_harness packages/domains/terminal/src/server/runtime/pty-signal-mirror.test.ts
# Replacing a session (agent switch, restart): the outgoing exit's deferred cleanup leaves the new one registered.
run_harness packages/domains/terminal/src/server/runtime/pty-replace-cleanup.test.ts
# Round-6 review regression L2: relay requests run as the hub; a failed one is asked again.
run_harness packages/domains/terminal/src/server/runtime/review-regressions-relay.test.ts
# Terminal — createPty main-authoritative resolver wiring (null hint + ledger id ⇒ resume).
run_harness packages/domains/terminal/src/server/runtime/createpty-resolver.test.ts
# createPty resumes a moved Claude transcript from its folder; never fresh over an existing one.
run_harness packages/domains/terminal/src/server/runtime/createpty-resume-location.test.ts
run_harness packages/domains/terminal/src/server/runtime/createpty-codex-no-daemon.test.ts
# An agent that dies mid-session unasked is resumed in place, not buried under a recovery shell.
run_harness packages/domains/terminal/src/server/runtime/pty-auto-resume.test.ts
# A hub restart: the session a previous run left running is adopted (attached), never
# re-launched or replaced; what cannot be adopted is surfaced with attach/stop.
run_harness packages/domains/terminal/src/server/runtime/pty-attach.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-adoption-handoff.test.ts
run_harness packages/domains/terminal/src/server/runtime/unattached-sessions.test.ts
run_harness packages/domains/terminal/src/server/runtime/keyed-serializer.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-store-kill.test.ts
run_harness packages/domains/terminal/src/server/runtime/pty-store-computer-offline.test.ts
run_harness packages/domains/terminal/src/server/runtime/live-conversations.test.ts



# Side-car supervisor crash-recovery (slice 2.5.1 HARD GATE). Also stop() as quit
# awaits it, and parent death against the REAL hub bundle (rebuilt on demand): a
# supervised hub never outlives its app; a standalone one is untouched. Three files
# (shared sidecar-server-supervisor-harness.ts) so the real deadlines run in parallel.
run_harness packages/apps/app/src/main/sidecar-server-supervisor.test.ts
run_harness packages/apps/app/src/main/sidecar-server-supervisor-parent-death.test.ts
run_harness packages/apps/app/src/main/sidecar-server-supervisor-real-stop.test.ts

# Local-computer supervisor exit reporting — the computer owns every agent pty, so
# its exits must stay observable (they killed whole fleets silently before). Also
# stop() as quit awaits it, and parent death against the REAL computer bundle
# (rebuilt on demand): a supervised computer never outlives its app.
run_harness packages/apps/app/src/main/local-computer-supervisor.test.ts
# The local computer on every remote hub the client lists: joins, mints, recovery.
run_harness packages/apps/app/src/main/local-computer-hubs.test.ts

# e2e stale-process reaper: must never match the dev app's live computer (doing so
# SIGTERM'd every agent on the machine once per `pnpm test:e2e`).
run_harness packages/apps/app/e2e/fixtures/stale-processes.test.ts

# e2e runtime-dir pruner: only dirs whose owning pid is dead (231 GB of leftovers
# filled the disk); a concurrent group's live worker dirs must survive.
run_harness packages/apps/app/e2e/fixtures/stale-runtime-dirs.test.ts

# node-pty install health (shared by the e2e gate, the computer's spawn errors and
# Doctor): an install that skipped its scripts (pendingBuilds, or a non-executable
# spawn-helper) is named with its fix.
run_harness packages/shared/platform/src/node-pty-install.test.ts
# e2e install-health gate: such an install must stop the run with the fix named.
run_harness packages/apps/app/e2e/fixtures/install-health.test.ts
# e2e chat_events seeding: batched by size, so a session of any size seeds (row-count
# batches made one round trip as big as its 10,000 events).
run_harness packages/apps/app/e2e/fixtures/chat-seed.test.ts

# Wave 5 — taskEvents bus + REST routes + MCP tools + CLI integration
run_harness packages/domains/task/src/server/events.test.ts
run_harness packages/apps/api/src/http/rest-api/resolve-warm.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/archive.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/archive-many.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/create.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/delete.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/unarchive.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/update.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/estimate.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/layout.test.ts
# `slay tasks done [--close]`: the done INTENT (project completed column) — not
# PATCH's status-alias resolution. See tasks/done.ts.
run_harness packages/apps/api/src/http/rest-api/tasks/done.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/triage.test.ts
# Wave-3 CLI cutover — dark hub REST read/CRUD surface consumed by the CLI.
run_harness packages/apps/api/src/http/rest-api/tasks/list.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/get.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/search.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/subtasks.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/blockers.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/blocking.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/blocked.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/reports.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/findings.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/controls.test.ts
run_harness packages/domains/task/src/server/reports.test.ts
run_harness packages/domains/task/src/server/mentions.test.ts
run_harness packages/domains/task/src/server/reports-router.test.ts
run_harness packages/domains/task/src/server/controls.test.ts
run_harness packages/apps/computer/src/handlers/agent-reports.test.ts
run_harness packages/apps/hub/src/agent-reports-relay-consumer.test.ts
run_harness packages/domains/task/src/server/findings-router.test.ts
run_harness packages/apps/computer/src/handlers/agent-findings.test.ts
# Agent state history (the Timeline): spans per tab, boot close, prune, the hub's wiring.
run_harness packages/domains/task/src/server/agent-states.test.ts
run_harness packages/apps/hub/src/agent-state-history.test.ts
run_harness packages/apps/hub/src/needs-you-watch.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/tags.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/progress.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/reset-conversation.test.ts
# /api/chat/* (slay chat) against a stub chat runtime: addressing, prompts, send, wait outcomes.
run_harness packages/apps/api/src/http/rest-api/chat/chat.test.ts
# Chat REST routes read history in bounded pages (projection snapshot / event pages), never
# one whole-history answer; each route equals its whole-history result.
run_harness packages/apps/api/src/http/rest-api/chat/chat-history-bounded.test.ts
# /api/agent/* (slay agent): one surface dispatching to the chat core or the pty runtime.
run_harness packages/apps/api/src/http/rest-api/agent/agent.test.ts
run_harness packages/apps/api/src/http/rest-api/tags/crud.test.ts
run_harness packages/apps/api/src/http/rest-api/projects/list.test.ts
run_harness packages/apps/api/src/http/rest-api/projects/resolve-by-path.test.ts
run_harness packages/apps/api/src/http/rest-api/projects/crud.test.ts
# `slay init` hub-state half: skill rows + the installedVersion content-hash compare.
run_harness packages/apps/api/src/http/rest-api/projects/skills.test.ts
run_harness packages/apps/api/src/http/rest-api/settings/default-agent.test.ts
run_harness packages/apps/api/src/http/rest-api/templates/crud.test.ts
run_harness packages/apps/api/src/http/rest-api/panels/crud.test.ts
run_harness packages/apps/api/src/http/rest-api/automations/crud.test.ts
run_harness packages/apps/api/src/http/rest-api/switch-refusal.test.ts
# A frame over the computer link limit (frameTooLarge) answers 413, never an opaque 500.
run_harness packages/apps/api/src/http/rest-api/computer-frame-limit.test.ts
run_harness packages/apps/api/src/http/rest-api/computer-frame-limit-routes.test.ts
run_harness packages/apps/api/src/http/rest-api/request-abort.test.ts
run_harness packages/apps/api/src/http/rest-api/artifacts/list.test.ts
run_harness packages/apps/api/src/http/rest-api/views/artifacts.test.ts
run_harness packages/apps/api/src/http/rest-api/artifacts/crud.test.ts
# Artifact CONTENT transfer — byte-exactness of the streamed create/upload/read
# paths (fixtures are deliberately not valid utf-8, so any string hop shows up).
run_harness packages/apps/api/src/http/rest-api/artifacts/content.test.ts
run_harness packages/apps/api/src/http/rest-api/artifacts/stream-ranges.test.ts
run_harness packages/apps/api/src/http/rest-api/artifacts/stream-chunks.test.ts
run_harness packages/apps/computer/src/handlers/content-range-responsiveness.test.ts
# Workspace file raw bytes routed to the owning computer (slz-file:// previews on a remote hub).
run_harness packages/apps/api/src/http/rest-api/files/raw.test.ts
# Artifact VERSION HISTORY routes (write/append + versions *). Byte-exactness of
# the streamed write/append bodies and the blob-streamed version read, plus the
# `Error [CODE]: …` 400 contract the CLI prints verbatim.
run_harness packages/apps/api/src/http/rest-api/artifacts/versions.test.ts
# Artifact title+content search — the scan reads the blob store, so it can only
# run host-side; asserts the CLI's exact result shape + flag semantics.
run_harness packages/apps/api/src/http/rest-api/artifacts/search.test.ts
run_harness packages/apps/api/src/http/rest-api/agent-hook-attention.test.ts
run_harness packages/apps/api/src/http/mcp-tools/archive-task.test.ts
run_harness packages/apps/api/src/http/mcp-tools/archive-many-task.test.ts
run_harness packages/apps/api/src/http/mcp-tools/create-task.test.ts
run_harness packages/apps/api/src/http/mcp-tools/annotations.test.ts
run_harness packages/apps/api/src/http/mcp-app/mcp-app.test.ts
run_harness packages/apps/api/src/http/mcp-tools/delete-task.test.ts
run_harness packages/apps/api/src/http/mcp-tools/unarchive-task.test.ts
run_harness packages/apps/api/src/http/mcp-tools/update-task.test.ts
run_harness packages/apps/api/src/http/mcp-tools/estimate.test.ts
# Warm-pool session → task fallback for MCP tools (mirrors the CLI/REST fallback above).
run_harness packages/apps/api/src/http/mcp-tools/get-current-task-id.test.ts
run_harness packages/apps/api/src/http/mcp-tools/create-subtask.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/open.test.ts
run_harness packages/apps/api/src/http/rest-api/auth-deep-link.test.ts
run_harness packages/apps/cli/test/tasks-rest.test.ts
run_harness packages/apps/cli/test/report-rest.test.ts
run_harness packages/apps/cli/test/views-rest.test.ts

# CLI command tests (better-sqlite3 + ESM interop). @dagrejs/dagre (pulled transitively
# via the ai-config barrel) is mocked by the harness config — the real ESM build trips
# Node's require(esm)-in-cycle guard.
run_harness packages/apps/cli/test/db.test.ts
run_harness packages/apps/cli/test/tags.test.ts
run_harness packages/apps/cli/test/templates.test.ts
run_harness packages/apps/cli/test/automations.test.ts
run_harness packages/apps/cli/test/tasks-ext.test.ts
run_harness packages/apps/cli/test/triage-rest.test.ts
run_harness packages/apps/cli/test/projects-update.test.ts
# Wave-3 CLI read commands routed through REST (hub-aware cutover).
run_harness packages/apps/cli/test/cli-read-rest.test.ts
run_harness packages/apps/cli/test/panels-layout.test.ts
# slay chat / slay agent → /api/chat + /api/agent over a scripted chat runtime: exit codes, answers, self-wait guard.
run_harness packages/apps/cli/test/chat-rest.test.ts
# Shell completions are generated from the command tree (nothing to keep in sync by hand).
run_harness packages/apps/cli/src/commands/completions.test.ts
run_harness packages/apps/cli/src/commands/settings.test.ts
run_harness packages/apps/cli/src/commands/transfers.test.ts
# `slay pty`: unattached sessions in `list`, `unattached`, `attach`, `kill` (its --json unchanged).
run_harness packages/apps/cli/src/commands/pty.test.ts
run_harness packages/apps/api/src/http/rest-api/transfers.test.ts
# Wave-3.5 CLI artifact commands routed through REST — metadata AND content
# (read/create/upload/delete/download), incl. a no-local-database suite.
run_harness packages/apps/cli/test/cli-artifacts-rest.test.ts
# The rest of that cutover: search / update / write / append / versions *. Runs
# entirely with SLAYZONE_ROOT on an EMPTY dir — the hub owns the DB, the blobs and
# the artifact files; the CLI owns none of them. `path` is the one command left
# that opens the DB, and this suite asserts that too.
run_harness packages/apps/cli/test/cli-artifacts-versions-rest.test.ts
# `slay tasks done` (incl. --close) + `slay init` against a hub, with NO local DB.
run_harness packages/apps/cli/test/done-init-rest.test.ts

if [ -n "$LINEAR_API_KEY" ]; then
  run_test_no_loader packages/domains/integrations/src/electron/handlers.integration.linear.test.ts
else
  skip_suite packages/domains/integrations/src/electron/handlers.integration.linear.test.ts \
    "live Linear API: runs only with LINEAR_API_KEY set"
fi
if [ -n "$GITHUB_TOKEN" ]; then
  run_test_no_loader packages/domains/integrations/src/electron/handlers.integration.github.test.ts
else
  skip_suite packages/domains/integrations/src/electron/handlers.integration.github.test.ts \
    "live GitHub API: runs only with GITHUB_TOKEN set"
fi

# Swept in 2026-10-22: these suites existed (most passed untouched) but no runner ran
# them.
run_harness packages/apps/app/src/main/db/v127-disk-migration.test.ts
run_harness packages/apps/app/src/main/raise-fd-limit.test.ts
run_harness packages/apps/cli/test/artifacts-mv.test.ts
run_harness packages/apps/cli/test/hub.test.ts
# A stored hub target (`slay hub use/login`) never retargets a task terminal's task
# commands; break-glass keeps its session apart from the stored target.
run_harness packages/apps/cli/test/hub-target-scope.test.ts
run_harness packages/apps/cli/test/init-skills.test.ts
run_harness packages/apps/cli/test/panels.test.ts
run_harness packages/domains/agent-panels/src/agent-status/useIdleTasks.test.ts
run_harness packages/domains/ai-config/src/client/skill-validation.test.ts
run_harness packages/domains/ai-config/src/shared/provider-registry.test.ts
run_harness packages/domains/ai-config/src/client/sync-view-model.test.ts
# The repo's checked-in .claude/.agents skills equal the built-in library (dogfooding).
run_harness packages/domains/ai-config/src/client/repo-skills-in-sync.test.ts
run_harness packages/domains/automations/src/server/history.test.ts
run_harness packages/domains/diagnostics/src/server/self-heal.test.ts
run_harness packages/domains/integrations/src/server/credentials.test.ts
run_harness packages/domains/integrations/src/server/credential-migration.test.ts
run_harness packages/domains/integrations/src/server/hub-cipher.test.ts
run_harness packages/domains/integrations/src/server/sync.test.ts
run_harness packages/domains/integrations/src/server/sync-remote-archive.test.ts
run_harness packages/domains/projects/src/client/useProjectLockGuard.test.ts
run_harness packages/domains/projects-contracts/src/columns.test.ts
run_harness packages/domains/projects-contracts/src/resolve-repo.test.ts
run_harness packages/domains/projects-contracts/src/placements.test.ts
run_harness packages/domains/computers/src/shared/computer-labels.test.ts
run_harness packages/domains/file-editor/src/shared/dir-picker.test.ts
run_harness packages/domains/dialogs/src/useDialogStore.test.ts
run_harness packages/domains/task-browser/src/client/dom-picker.test.ts
run_harness packages/domains/task-browser/src/client/scale.test.ts
# Task browser tabs stay live off screen (keeper parks, never destroys).
run_harness packages/domains/task-browser/src/client/browser-view-keeper.test.ts
run_harness packages/domains/task-terminals/src/client/chat/autocomplete/autocomplete.test.ts
run_harness packages/domains/task-terminals/src/client/chat/autocomplete/cli-custom-commands.test.ts
run_harness packages/domains/task-terminals/src/client/chat/autocomplete/ranking.test.ts
run_harness packages/domains/task-terminals/src/client/chat/attachments/prepare-attachment.test.ts
run_harness packages/domains/task-terminals/src/client/chat/prompt-history.test.ts
run_harness packages/domains/task-terminals/src/client/chat/prompts/prompt-options.test.ts
run_harness packages/domains/task-terminals/src/client/chat/prompts/acp-approval-options.test.ts
run_harness packages/domains/task-terminals/src/client/chat/prompts/prompt-answers.test.ts
run_harness packages/domains/task-terminals/src/client/chat/skill-filter.test.ts
run_harness packages/domains/task-terminals/src/client/chat/turn-outline.test.ts
run_harness packages/domains/task-terminals/src/client/chat/turn-trigger-notification.test.ts
run_harness packages/domains/task-terminals/src/client/chat/history-summary.test.ts
run_harness packages/domains/terminal/src/shared/chat-activity.test.ts
run_harness packages/domains/terminal/src/shared/chat-turn-changes.test.ts
run_harness packages/domains/task-terminals/src/client/chat/tool-cards/parsers.test.ts
run_harness packages/domains/task-terminals/src/client/chat/files-changed/session-file-changes.test.ts
run_harness packages/domains/task-terminals/src/client/chat/files-changed/session-file-changes.codex.test.ts
run_harness packages/domains/task-terminals/src/client/chat/compact-entry.test.ts
run_harness packages/domains/task-terminals/src/client/chat/diff-comments/format.test.ts
run_harness packages/domains/task-terminals/src/client/chat/palette/chat-palette-commands.test.ts
run_harness packages/domains/task-terminals/src/client/chat/turn-outline-palette.test.ts
run_harness packages/domains/task-terminals/src/client/chat/pinned-palette.test.ts
run_harness packages/domains/task-terminals/src/client/chat/pinned-messages.test.ts
run_harness packages/domains/task-terminals/src/client/get-tab-label.test.ts
run_harness packages/domains/task/src/server/ops/create-project-guard.test.ts
run_harness packages/domains/task/src/server/ops/create-warm-reserve.test.ts
run_harness packages/domains/task/src/server/ops/triage.test.ts
# Snooze waking: clearing a snooze wakes the task (unread); the hub scheduler.
run_harness packages/domains/task/src/server/snooze-wake.test.ts
run_harness packages/domains/task/src/server/close-reads.test.ts
run_harness packages/domains/task/src/server/complete-tasks.test.ts
run_harness packages/domains/task/src/server/complete-linked.test.ts
run_harness packages/domains/task/src/server/task-actions.test.ts
run_harness packages/domains/task/src/server/ops/chat-flag-seeding.test.ts
run_harness packages/domains/task/src/server/ops/random-default-agent.test.ts
run_harness packages/domains/task/src/server/ops/chat-starting-values.test.ts
run_harness packages/domains/task/src/server/ops/task-paths-delegate.test.ts
run_harness packages/domains/task/src/server/ops/artifacts-sidebar.test.ts
# Panel layout dual-write: panelLayout ↔ panel_visibility/panel_sizes, templates copy it.
run_harness packages/domains/task/src/server/ops/panel-layout-dual-write.test.ts
# Task estimates: create / update / clear / duplicate (v241).
run_harness packages/domains/task/src/server/ops/estimate.test.ts
run_harness packages/domains/projects/src/server/estimate-scale.test.ts
run_harness packages/domains/task/src/server/ops/browser-tab-isolated.test.ts
run_harness packages/domains/task/src/server/ops/load-board-rows-position.test.ts
run_harness packages/domains/task/src/server/ops/mutation-scope.test.ts
run_harness packages/domains/task/src/server/ops/load-board-card-rows.test.ts
run_harness packages/domains/task/src/server/ops/load-board-changes.test.ts
run_harness packages/domains/task/src/server/ops/search.test.ts
run_harness packages/domains/task/src/server/ops/load-board-archived.test.ts
run_harness packages/domains/task/src/server/task-moves-push.test.ts
# A task's main-agent spawn props + cwd (worktree > base dir > bound child repo > root),
# shared by the desktop task page and the hub's task.startMainAgent.
run_harness packages/domains/task/src/shared/main-terminal.test.ts
# task.startMainAgent: the hub starts a task's main agent (pty or chat) only when none is
# live, once under concurrent calls, with the cwd resolved on the hub.
run_harness packages/domains/task/src/server/main-agent.test.ts
# agentSessions.current: its computer offline is PRECONDITION_FAILED, never "no session" (S8).
run_harness packages/domains/task/src/server/agent-sessions-router.test.ts
run_harness packages/domains/task-contracts/src/api/update.test.ts
run_harness packages/domains/task-contracts/src/handoff.test.ts
run_harness packages/domains/task-contracts/src/card-row.test.ts
run_harness packages/domains/task-contracts/src/task-columns.test.ts
run_harness packages/domains/task-contracts/src/panel-config.test.ts
run_harness packages/domains/task-contracts/src/reports.test.ts
run_harness packages/domains/task-contracts/src/findings.test.ts
run_harness packages/domains/task-contracts/src/timeline.test.ts
# Render modes: video is inferred from its extension and stays binary (never read as text).
run_harness packages/domains/task-contracts/src/render-modes.test.ts
run_harness packages/domains/task-contracts/src/reparent-validation.test.ts
# Task panel layout (columns of tab groups): pure ops, legacy panel_visibility/panel_sizes
# adapters (derive ∘ project round-trip), parsing from disk, built-in layouts.
run_harness packages/domains/task-contracts/src/layout/ops.test.ts
run_harness packages/domains/task-contracts/src/layout/terminal-panels.test.ts
run_harness packages/domains/task-contracts/src/layout/legacy.test.ts
run_harness packages/domains/task-contracts/src/layout/settings.test.ts
run_harness packages/domains/task-contracts/src/layout/classic.test.ts
run_harness packages/domains/task-contracts/src/layout/instances.test.ts
# Step 12 kinds: web page URLs, Artifact panels, one-per-task kinds (settings parse, adding).
run_harness packages/domains/task-contracts/src/layout/kinds.test.ts
# Layout definitions: switching (match by kind, park live leftovers), dirty detection, task_layouts.
run_harness packages/domains/task-contracts/src/layout/definitions.test.ts
run_harness packages/domains/task-contracts/src/layout/remote.test.ts
run_harness packages/domains/terminal/src/shared/chat-timeline.test.ts
run_harness packages/domains/terminal/src/shared/chat-transcript.test.ts
run_harness packages/domains/terminal/src/shared/codex-plan-review.test.ts
# Replay guards: batch = one by one (both providers), never changes its input, linear,
# indexes = scans after every event.
run_harness packages/domains/terminal/src/shared/chat-timeline-replay.test.ts
# Timeline checkpoint: decode + rest of events = full replay; reducer version hash guard.
run_harness packages/domains/terminal/src/shared/chat-timeline-checkpoint.test.ts
# Schedules the agent set (CronCreate): tool calls → schedules, firings, cron next runs.
run_harness packages/domains/terminal/src/shared/agent-schedules.test.ts
run_harness packages/domains/terminal/src/shared/chat-timeline-session-move.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-timeline-projection.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-timeline-worker.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-workspace-tracker.test.ts
run_harness packages/domains/terminal/src/server/runtime/chat-workspace.integration.test.ts
run_harness packages/domains/terminal/src/server/workspace-changes-store.test.ts
run_harness packages/domains/terminal/src/shared/workspace-changes.test.ts
# Chat commands wait for the tab's latest hydrate (a reload's too); a failed one holds nothing.
run_harness packages/domains/terminal/src/shared/chat-session-ready.test.ts
run_harness packages/domains/terminal/src/shared/chat-open-timing.test.ts
run_harness packages/domains/terminal/src/shared/turn-file-changes.test.ts
run_harness packages/domains/terminal/src/shared/codex-file-changes.test.ts
run_harness packages/domains/terminal/src/shared/chat-timeline.codex-usage.test.ts
run_harness packages/domains/terminal/src/electron/usage.test.ts
run_harness packages/domains/terminal/src/server/usage-router.test.ts
run_harness packages/domains/terminal/src/server/agent-limits-reader.test.ts
run_harness packages/domains/terminal/src/shared/chat-timeline.steer.test.ts
run_harness packages/domains/terminal/src/shared/persistent-index.test.ts
# Reducer: token streaming (live state, finalize in place) + command tasks (chat plan 3.2 / 3.9).
run_harness packages/domains/terminal/src/shared/chat-timeline-streaming.test.ts
# A streaming tool input as far as it arrived; per-row live block notifications (chat plan 3.2).
run_harness packages/domains/terminal/src/client/partial-json.test.ts
run_harness packages/domains/terminal/src/client/live-blocks.test.ts
run_harness packages/domains/terminal/src/client/useLoopMode.test.ts
run_harness packages/domains/terminal/src/client/web-link-provider.test.ts
run_harness packages/domains/terminal/src/server/adapters/copilot-adapter.test.ts
run_harness packages/domains/terminal/src/server/adapters/encode-submit.test.ts
run_harness packages/domains/terminal/src/server/adapters/gemini-adapter.test.ts
run_harness packages/domains/terminal/src/server/adapters/qwen-adapter.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-code-adapter.test.ts
# One Claude process's task_* frames → command tasks (Bash/Monitor) or sub-agents; task control requests.
run_harness packages/domains/terminal/src/server/agents/claude-command-tasks.test.ts
# Session-file <task-notification> records → what opened an agent-started turn (Monitor events, …).
run_harness packages/domains/terminal/src/server/agents/claude-task-notifications.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-session-driver.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-turn-attribution.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-session-import.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-content.test.ts
# Stream-format drift check (chat plan 0.5): recorded real-CLI transcripts through the adapter.
run_harness packages/domains/terminal/src/server/agents/claude-stream-drift.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-hook-output.test.ts
run_harness packages/domains/terminal/src/server/files-scan.test.ts
run_harness packages/domains/terminal/src/server/runtime/session-registry.test.ts
run_harness packages/domains/terminal/src/server/shell-env.test.ts
run_harness packages/domains/terminal/src/server/skills.test.ts
run_harness packages/domains/terminal/src/server/commands.test.ts
run_harness packages/domains/terminal-contracts/src/agent-event-handler.test.ts
run_harness packages/domains/terminal-contracts/src/auto-start.test.ts
# Chat blob refs: base64 payloads stored out-of-line; lossless, forged refs escaped.
run_harness packages/domains/terminal-contracts/src/chat-blobs.test.ts
# Archived conversation export resolves stored images back inline (v13 export = v12 export).
run_harness packages/domains/settings/src/client/tabs/archive-export.test.ts
run_harness packages/domains/terminal-contracts/src/api-retry.test.ts
run_harness packages/domains/terminal-contracts/src/agent-limits.test.ts
# The conversation ids a fresh agent spawn passes (desktop terminal + hub startMainAgent).
run_harness packages/domains/terminal-contracts/src/spawn-conversation-ids.test.ts
run_harness packages/domains/terminal-contracts/src/bg-shell-helpers.test.ts
run_harness packages/domains/terminal-contracts/src/chat-effort.test.ts
run_harness packages/domains/terminal-contracts/src/chat-model.test.ts
run_harness packages/domains/terminal-contracts/src/chat-model-catalog.test.ts
run_harness packages/domains/terminal-contracts/src/chat-mode.test.ts
run_harness packages/domains/terminal-contracts/src/chat-capabilities.test.ts
# Composer suggestion badges: settings parse + which badges a chat shows.
run_harness packages/domains/terminal-contracts/src/composer-suggestions.test.ts
# The chat availability message: a known unavailable reason (a removed computer) is shown.
run_harness packages/domains/terminal-contracts/src/computer-chat.test.ts
run_harness packages/domains/terminal-contracts/src/chat-provider.test.ts
run_harness packages/domains/terminal-contracts/src/chat-attachments.test.ts
run_harness packages/domains/terminal-contracts/src/chat-pinned-message.test.ts
run_harness packages/domains/terminal-contracts/src/key-sequences.test.ts
run_harness packages/domains/terminal-contracts/src/osc.test.ts
run_harness packages/domains/terminal-contracts/src/terminal-state-labels.test.ts
run_harness packages/domains/worktrees/src/client/CopyFilesDialog.utils.test.ts
run_harness packages/domains/worktrees/src/client/ignored-tree-loader.test.ts
run_harness packages/domains/worktrees/src/client/diff-text-loader.test.ts
run_harness packages/shared/diff-view/src/parse-diff.test.ts
run_harness packages/domains/file-editor/src/client/long-lines.test.ts
run_harness packages/domains/worktrees/src/client/utils.test.ts
# Git panel reads: batched per hub/computer, routed to the task's target.
run_harness packages/domains/worktrees/src/client/useProjectRepos.test.tsx
run_harness packages/domains/task/src/client/task-detail/gitViewPath.test.ts
run_harness packages/domains/worktrees/src/server/list-project-repos.test.ts
run_harness packages/domains/worktrees/src/server/remove-worktree.test.ts
run_harness packages/domains/worktrees/src/server/resolve-graph.test.ts
run_harness packages/domains/worktrees/src/server/resolve-graph.visual.test.ts

# Known-red suites, skipped visibly with the reason instead of failing every run. Each
# has a follow-up task; drop the skip_suite line when the suite is fixed.
skip_suite packages/domains/task-terminals/src/client/chat/__perf__/baseline.test.ts \
  "timing benchmark against a committed baseline (machine-dependent); run it with pnpm test:chat:perf"
skip_suite packages/domains/chat-runtime/src/server/__perf__/timeline-restore.perf.test.ts \
  "event-loop measurement of many chats' timeline projections (machine-dependent, minutes); run it by hand, see its header"
skip_suite packages/domains/chat-runtime/src/server/__perf__/blob-backfill.perf.test.ts \
  "event-loop + read-count measurement of the blob backfill (machine-dependent, minutes); run it by hand, see its header"
skip_suite packages/domains/chat-runtime/src/server/__perf__/real-store-open.perf.test.ts \
  "chat open measurement against a local store copy; run it by hand, see its header"

# jsdom React client suites (vi.mock + JSX + @vitest-environment jsdom) run under the
# app's vitest config, not the node harness config above. The app
# vitest config wires @vitejs/plugin-react with the React Compiler, set up exactly as
# the renderer build runs it (@slayzone/react-compiler-config), so these suites test
# components compiled the way they ship; react-compiler-canary.test.tsx pins that.
# Explicit file paths override vitest's default include glob so only these run.
#
# A few non-jsdom node suites ride along here for other reasons (vi.mock, node:sqlite).
run_vitest_files "vitest (jsdom client suites)" \
  packages/domains/task-terminals/src/client/chat/ChatStorageNotice.stability-audit.test.tsx \
  packages/apps/app/src/main/task-windows.test.ts \
  packages/apps/app/src/renderer/src/react-compiler-canary.test.tsx \
  packages/apps/app/src/main/boot-config.test.ts \
  packages/apps/app/src/main/renderer-csp.test.ts \
  packages/apps/app/src/main/direct-link-gate.test.ts \
  packages/apps/app/src/main/direct-link-issued.test.ts \
  packages/apps/app/src/main/debugger-holders.test.ts \
  packages/apps/app/src/main/hub-tokens.test.ts \
  packages/apps/app/src/main/hub-socket-status.test.ts \
  packages/apps/app/src/main/hub-credentials-key.test.ts \
  packages/apps/app/src/main/sidecar-failure-message.test.ts \
  packages/shared/transport/src/client/federation.test.tsx \
  packages/shared/transport/src/client/client-host.test.ts \
  packages/shared/transport/src/client/hubClientCache.test.ts \
  packages/shared/transport/src/client/hubCapabilities.test.ts \
  packages/shared/transport/src/client/hubDataGeneration.test.ts \
  packages/shared/transport/src/client/hubCompat.test.ts \
  packages/shared/transport/src/client/runtime.test.ts \
  packages/shared/transport/src/client/compactBytes.test.ts \
  packages/shared/transport/src/client/deviceSettingsLink.test.ts \
  packages/apps/web-shell/src/window-api.test.ts \
  packages/apps/web-shell/src/artifact-export.test.ts \
  packages/apps/web-shell/src/client-save.test.ts \
  packages/apps/web-shell/src/mermaid-export-source.test.ts \
  packages/apps/web-shell/src/hub-health.test.ts \
  packages/shared/transport/src/client/electron-bootstrap.test.ts \
  packages/shared/editor/src/use-artifact-upload.test.tsx \
  packages/shared/transport/src/client/connectDeadlineLink.test.ts \
  packages/shared/transport/src/client/shareSubscriptionsLink.test.ts \
  packages/shared/transport/src/client/shareSubscriptions.ws.test.ts \
  packages/shared/transport/src/client/connectPacing.test.ts \
  packages/shared/transport/src/client/connectHandshake.test.ts \
  packages/shared/transport/src/client/wsReconnect.test.ts \
  packages/shared/transport/src/client/direct-link.test.ts \
  packages/shared/transport/src/client/direct-lease-keeper.test.ts \
  packages/shared/transport/src/direct/rtc-channel.test.ts \
  packages/shared/transport/src/client/direct-rtc.test.ts \
  packages/shared/transport/src/client/direct-write-order.test.ts \
  packages/shared/transport/src/client/direct-pty-read.test.ts \
  packages/shared/transport/src/client/direct-task-data.test.ts \
  packages/shared/transport/src/client/direct-connection.test.ts \
  packages/shared/transport/src/client/hub-keepalive.test.ts \
  packages/domains/diagnostics/src/server/boot-steps.test.ts \
  packages/shared/transport/src/client/hubOwnershipStore.test.ts \
  packages/shared/transport/src/client/hubConnection.test.tsx \
  packages/shared/transport/src/client/provider.test.tsx \
  packages/shared/transport/src/client/paneQueries.test.tsx \
  packages/shared/transport/src/client/hubIssues.test.ts \
  packages/shared/transport/src/client/hubAuthHold.test.ts \
  packages/shared/transport/src/client/hubSocketLog.test.ts \
  packages/shared/transport/src/client/socketCloseCodes.test.ts \
  packages/shared/transport/src/client/wsLinkPatch.test.ts \
  packages/shared/transport/src/client/hubCallStats.test.ts \
  packages/shared/transport/src/client/computerConnect.test.tsx \
  packages/shared/transport/src/client/inProcessHub.test.tsx \
  packages/domains/tasks/src/client/useCompleteAndCloseTask.test.tsx \
  packages/domains/tasks/src/client/useBoardRefresh.test.tsx \
  packages/domains/tasks/src/client/ProjectTaskLibrary.test.tsx \
  packages/domains/search/src/SearchDialog.algorithm.test.ts \
  packages/domains/search/src/hub-task-hits.test.ts \
  packages/domains/search/src/useHubTaskSearch.test.tsx \
  packages/domains/task/src/client/CreateTaskDialog.test.tsx \
  packages/domains/task/src/client/TaskDetailPage.test.tsx \
  packages/domains/task/src/client/coalesced-invalidate.test.ts \
  packages/domains/task/src/client/task-detail/useWorkspacePathProbe.test.tsx \
  packages/domains/task/src/client/TaskMetadataSidebar.test.tsx \
  packages/domains/task/src/client/terminal-first.test.ts \
  packages/domains/task/src/client/TaskHistoryPanel.test.tsx \
  packages/domains/task/src/client/BlockerDialog.test.tsx \
  packages/domains/task/src/client/taskDetailCache.test.ts \
  packages/domains/task-browser/src/client/useBrowserViewEvents.test.tsx \
  packages/domains/task-browser/src/client/browser-host.test.ts \
  packages/domains/task-browser/src/client/useBrowserEngagementForwarder.test.tsx \
  packages/domains/task-browser/src/client/useHubIsLocal.test.tsx \
  packages/domains/task-browser/src/client/useBrowserRelayHost.test.tsx \
  packages/domains/task-browser/src/client/useBrowserFind.test.tsx \
  packages/domains/task-browser/src/client/useBrowserLock.test.tsx \
  packages/domains/task-browser/src/client/useBrowserImportUrls.test.tsx \
  packages/domains/task-browser/src/client/DeviceWebview.test.tsx \
  packages/domains/terminal/src/client/useChatSession.test.tsx \
  packages/domains/terminal/src/client/useChatAvailability.test.tsx \
  packages/domains/terminal/src/client/useComputerOffline.test.tsx \
  packages/domains/terminal/src/client/useTerminalStateStore.reconcile.test.tsx \
  packages/domains/terminal/src/client/review-integration-upgrade.test.tsx \
  packages/domains/worktrees/src/server/composite-ops.test.ts \
  packages/domains/worktrees/src/server/gh-pr-for-checkout.test.ts \
  packages/domains/worktrees/src/server/git-push.test.ts \
  packages/domains/worktrees/src/client/pr-task-map.test.ts \
  packages/domains/worktrees/src/server/login-shell-path.test.ts \
  packages/domains/worktrees/src/server/spawn-failure.test.ts \
  packages/domains/worktrees/src/server/branch-queries.test.ts \
  packages/domains/worktrees/src/server/git-watcher.test.ts \
  packages/domains/worktrees/src/server/untracked-diffs.test.ts \
  packages/shared/ui/src/use-stable-poll.test.ts \
  packages/apps/hub/src/fd-watch.test.ts \
  packages/domains/settings/src/client/tabs/HubCard.test.tsx \
  packages/domains/settings/src/client/tabs/ComputerFaults.test.tsx \
  packages/domains/settings/src/client/tabs/ComputerFolders.test.tsx \
  packages/domains/settings/src/client/tabs/HubProjectsTab.test.tsx \
  packages/domains/settings/src/client/tabs/HubSlackTab.test.tsx \
  packages/domains/settings/src/client/tabs/ComputerUnattachedSessions.test.tsx \
  packages/domains/settings/src/client/tabs/ComputerChatStorage.test.tsx \
  packages/domains/settings/src/client/HubIssueBanners.test.tsx \
  packages/domains/settings/src/client/tabs/direct-link-status.test.ts \
  packages/domains/settings/src/client/tabs/hub-socket-closes.test.ts \
  packages/domains/settings/src/client/tabs/hub-calls.test.ts \
  packages/domains/projects/src/client/ProjectLockScreen.test.tsx \
  packages/domains/projects/src/client/useProjectLockState.test.tsx \
  packages/domains/terminal/src/client/BackgroundJobsBanner.test.tsx \
  packages/domains/ai-config/src/client/state-sync-hooks.test.tsx \
  packages/domains/ai-config/src/client/stale-skill-counts.hub.test.tsx \
  packages/domains/ai-config/src/client/state-sync-components.test.tsx \
  packages/domains/ai-config/src/client/context-manager-slots.test.tsx \
  packages/domains/settings/src/client/tabs/settings-state-sync.test.tsx \
  packages/domains/settings/src/client/settings-route.test.ts \
  packages/domains/settings/src/client/settings-view-store.test.ts \
  packages/domains/settings/src/client/view/SettingsView.test.tsx \
  packages/domains/settings/src/client/tabs/use-default-agent.test.tsx \
  packages/domains/settings/src/client/tabs/DefaultAgentPicker.test.tsx \
  packages/domains/settings/src/client/tabs/NewTaskAgentCard.test.tsx \
  packages/domains/settings/src/client/AppearanceContext.test.tsx \
  packages/domains/agent-turns/src/client/useAgentTurns.test.tsx \
  packages/domains/task/src/client/useSharedCardHeights.test.tsx \
  packages/domains/task/src/client/panels/kinds/useTemporaryAgentLive.test.tsx \
  packages/apps/app/src/renderer/src/components/SecondaryTaskWindow.test.tsx \
  packages/apps/app/src/renderer/src/app-shell/project-path-diagnostics.test.tsx \
  packages/apps/app/src/renderer/src/app-shell/useProjectPathGuard.hub.test.tsx \
  packages/apps/app/src/renderer/src/app-shell/ActiveTabSync.read-clear.test.tsx \
  packages/apps/app/src/renderer/src/app-shell/AppSidePanels.hub.test.tsx \
  packages/domains/settings/src/client/tabs/BrowserExtensionsSettings.test.tsx \
  packages/domains/task-browser/src/client/BrowserPanelExtensions.test.tsx \
  packages/apps/app/src/renderer/src/floatingGlobalAgentBoot.test.tsx \
  packages/apps/renderer-app/src/ExtensionsModal.test.tsx \
  packages/domains/agent-panels/src/agent-status/agent-status-hooks.test.tsx \
  packages/domains/agent-panels/src/global-agent-panel/FloatingGlobalAgentPanel.test.tsx \
  packages/domains/agent-panels/src/global-agent-panel/GlobalAgentHubUnavailable.test.tsx \
  packages/domains/automations/src/client/automation-dialog/AutomationDialog.test.tsx \
  packages/domains/feedback/src/client/FeedbackDialog.test.tsx \
  packages/domains/search/src/SearchDialog.test.tsx \
  packages/domains/file-editor/src/client/SearchPanel.test.tsx \
  packages/domains/file-editor/src/client/CodeEditor.test.tsx \
  packages/apps/app/src/renderer/src/app-shell/useAppShortcuts.home-panels.test.tsx \
  packages/apps/app/src/renderer/src/hooks/useTabLifecycle.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatPanelKeyboard.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatEffort.test.tsx \
  packages/domains/task-terminals/src/client/chat/useAutoRetryOpen.test.tsx \
  packages/domains/task-terminals/src/client/chat/AgentProblemCard.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatMovingNotice.test.tsx \
  packages/domains/task-terminals/src/client/chat/files-changed/files-changed.test.tsx \
  packages/domains/task-terminals/src/client/chat/files-changed/WorkspaceChangesRow.test.tsx \
  packages/shared/diff-view/src/DiffView.line-action.test.tsx \
  packages/shared/diff-view/src/DiffView.scroll.test.ts \
  packages/domains/task-artifacts/src/client/DiffPreview.viewport.test.tsx \
  packages/domains/task-artifacts/src/client/ArtifactToolbarMenu.test.tsx \
  packages/domains/task-terminals/src/client/chat/diff-comments/diff-comments.test.tsx \
  packages/domains/task-terminals/src/client/chat/RewindPicker.test.tsx \
  packages/domains/task-terminals/src/client/chat/ComposerSubAgents.test.tsx \
  packages/domains/task-terminals/src/client/chat/ComposerFolderMove.test.tsx \
  packages/domains/task-terminals/src/client/chat/ComposerSchedules.test.tsx \
  packages/domains/worktrees/src/client/ConflictFileView.test.tsx \
  packages/shared/layout/src/SplitDivider.test.tsx \
  packages/domains/file-editor/src/client/SearchableCodeView.test.tsx \
  packages/domains/task-browser/src/client/useBrowserViewLifecycle.test.tsx \
  packages/domains/task/src/client/task-detail/usePersistenceSaves.test.tsx \
  packages/domains/file-editor/src/client/useFileTreeData.test.tsx \
  packages/domains/onboarding/src/client/CliInstallStep.test.tsx \
  packages/domains/onboarding/src/client/OnboardingDialog.test.tsx \
  packages/domains/onboarding/src/client/tutorial/TutorialAnimationModal.test.tsx \
  packages/domains/tags/src/client/CreateTagDialog.test.tsx \
  packages/domains/telemetry/src/client/TelemetryProvider.test.tsx \
  packages/domains/telemetry/src/client/telemetry.test.ts \
  packages/domains/telemetry/src/client/useTrack.test.tsx \
  packages/domains/leaderboard/src/convexAuth.test.tsx \
  packages/domains/leaderboard/src/LeaderboardPage.test.tsx \
  packages/domains/leaderboard/src/LeaderboardNudge.test.tsx \
  packages/domains/leaderboard/src/rankCard.test.ts \
  packages/shared/editor/src/ArtifactPicker.test.tsx \
  packages/shared/editor/src/rich-text-editor.mention.test.tsx \
  packages/shared/editor/src/rich-text-editor.tab-switch.test.tsx \
  packages/shared/editor/src/rich-text-editor.blur.test.tsx \
  packages/domains/projects/src/client/ProjectSettingsPanel.test.tsx \
  packages/domains/projects/src/client/project-settings-reseed.test.tsx \
  packages/domains/projects/src/client/ProjectComputerFolders.test.tsx \
  packages/domains/integrations/src/client/useIntegrationsTab.test.tsx \
  packages/domains/integrations/src/client/IntegrationCategoryGrid.test.tsx \
  packages/domains/integrations/src/client/ProjectIntegrationConnectionModal.test.tsx \
  packages/domains/integrations/src/client/useStatusSyncLockLookup.test.ts \
  packages/domains/task-artifacts/src/client/useArtifacts.test.tsx \
  packages/domains/task-browser/src/client/useBrowserPickElement.test.tsx \
  packages/domains/task-terminals/src/client/chat/autocomplete/useAutocomplete.test.tsx \
  packages/domains/task-terminals/src/client/chat/renderers.collapse.test.tsx \
  packages/domains/task-terminals/src/client/chat/renderers.api-retry.test.tsx \
  packages/domains/task-terminals/src/client/chat/AssistantAnswer.test.tsx \
  packages/domains/task-terminals/src/client/chat/codex-file-citations.test.tsx \
  packages/domains/task-terminals/src/client/chat/chat-link.test.ts \
  packages/domains/task-terminals/src/client/chat/links/link-view.test.ts \
  packages/domains/task-terminals/src/client/chat/links/rehype-code-urls.test.ts \
  packages/domains/task-terminals/src/client/chat/links/chat-links.test.tsx \
  packages/domains/task-terminals/src/client/chat/links/ChatMarkdown.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatSearch.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatDisplay.test.tsx \
  packages/domains/task-terminals/src/client/chat/tool-activity.test.ts \
  packages/domains/task-terminals/src/client/chat/chat-ui-components.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatFontSizeControl.test.tsx \
  packages/domains/task-terminals/src/client/chat/conversation-actions.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatLifecycle.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatMode.test.tsx \
  packages/domains/task-terminals/src/client/chat/chat-info-read.test.tsx \
  packages/domains/task-terminals/src/client/chat/useFollowBottom.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatComposer.test.tsx \
  packages/domains/task-terminals/src/client/TerminalSplitGroup.test.tsx \
  packages/domains/task-terminals/src/client/TerminalContainer.test.tsx \
  packages/domains/task-terminals/src/client/TerminalContainer.header-slot.test.tsx \
  packages/domains/task-terminals/src/client/chat/review-integration-upgrade.test.tsx \
  packages/domains/task-terminals/src/client/chat/useChatQueue.pending.test.tsx \
  packages/domains/task-terminals/src/client/chat/attachments/useChatAttachments.test.tsx \
  packages/domains/task-terminals/src/client/chat/UserMessageAttachments.test.tsx \
  packages/domains/task-terminals/src/client/chat/composer-state/useChatDraftPersistence.test.tsx \
  packages/domains/task-terminals/src/client/chat/answer-threads-panel.test.ts \
  packages/domains/task-terminals/src/client/chat/composer-state/review-integration-upgrade.test.tsx \
  packages/domains/task-terminals/src/client/chat/composer-state/review-offline-journal-expiry.test.tsx \
  packages/domains/task-terminals/src/client/chat/composer-state/useChatScrollMemory.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatComposer.test.tsx \
  packages/domains/task-terminals/src/client/chat/composer-suggestions/ComposerSuggestionBadges.test.tsx \
  packages/domains/settings/src/client/view/ComposerSuggestionsEditor.test.tsx \
  packages/domains/settings/src/client/view/ComposerSuggestionsPreview.test.tsx \
  packages/domains/task-terminals/src/client/chat/provider-wording.test.tsx \
  packages/domains/task-terminals/src/client/chat/prompts/codex-approvals.test.tsx \
  packages/shared/ui/src/agent-pills.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatQueueList.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatOpenFailure.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatStorageNotice.test.tsx \
  packages/domains/task-terminals/src/client/chat/renderers.prompts.test.tsx \
  packages/domains/task-terminals/src/client/chat/renderers.final-plan.test.tsx \
  packages/domains/task-terminals/src/client/chat/renderers.renderable.test.tsx \
  packages/domains/task-terminals/src/client/chat/tool-cards/tool-cards.test.tsx \
  packages/domains/task-terminals/src/client/chat/tool-cards/BashCard.test.tsx \
  packages/domains/task-terminals/src/client/chat/tool-cards/codex-cards.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatTimeline.streaming.test.tsx \
  packages/domains/task-terminals/src/client/chat/ChatTimeline.codex.test.tsx \
  packages/domains/task-terminals/src/client/chat/virtual-timeline.test.tsx \
  packages/domains/task-terminals/src/client/chat/row-ui-state.test.tsx \
  packages/domains/task-terminals/src/client/chat/timeline-reveal.test.tsx \
  packages/domains/task-terminals/src/client/chat/useTurnOutline.test.tsx \
  packages/domains/task-terminals/src/client/chat/prompts/PromptDock.test.tsx \
  packages/domains/task-terminals/src/client/useTaskTerminals.test.tsx \
  packages/domains/task-terminals/src/client/agent-sessions/TaskSessionsSource.test.tsx \
  packages/domains/task-terminals/src/client/agent-sessions/family-sessions.test.ts \
  packages/domains/task/src/client/ProcessDialog.test.tsx \
  packages/domains/task/src/client/ProcessesPanel.test.tsx \
  packages/domains/task/src/client/task-detail/useTaskTitleEditing.test.tsx \
  packages/domains/task/src/client/task-detail/useTaskTerminalSession.test.tsx \
  packages/domains/task/src/client/task-detail/useDevServerDetection.test.tsx \
  packages/domains/task/src/client/usePanelOwnership.test.tsx \
  packages/domains/app-shell/src/client/useExplodeMode.test.tsx \
  packages/domains/home/src/client/useHomePanelVisibility.test.tsx \
  packages/domains/home/src/client/ProjectsEmptyState.test.tsx \
  packages/domains/usage-analytics/src/client/useUsageAnalytics.test.tsx \
  packages/domains/task/src/client/TaskProgressPopover.test.tsx \
  packages/domains/task/src/client/WebPanelView.test.tsx \
  packages/domains/tasks/src/client/useKanbanSelectionKeyboard.test.tsx \
  packages/domains/tasks/src/client/KanbanListView.test.tsx \
  packages/domains/terminal/src/client/PtyContext.test.tsx \
  packages/domains/terminal/src/client/TerminalDeadOverlay.test.tsx \
  packages/domains/terminal/src/client/useUnattachedSession.test.tsx \
  packages/domains/terminal/src/client/TerminalStartError.test.tsx \
  packages/domains/terminal/src/client/TerminalSearchBar.test.tsx \
  packages/domains/terminal/src/client/terminal-focus-watch.test.ts \
  packages/domains/terminal/src/client/TerminalStatusPopover.test.tsx \
  packages/domains/terminal/src/client/useAgents.test.tsx \
  packages/domains/terminal/src/client/settled-flag.test.tsx \
  packages/domains/worktrees/src/client/CopyFilesDialog.test.tsx \
  packages/domains/worktrees/src/client/DiffRestButton.test.tsx \
  packages/domains/worktrees/src/client/DiffLoadIssue.test.tsx \
  packages/domains/worktrees/src/client/usePagedStashDiff.test.tsx \
  packages/domains/worktrees/src/client/loader-lifecycle.test.tsx \
  packages/domains/worktrees/src/client/WorktreesTab.test.tsx \
  packages/domains/worktrees/src/client/useBranchGraph.test.tsx \
  packages/domains/worktrees/src/client/ConflictPhaseContent.test.tsx \
  packages/domains/worktrees/src/client/scope-outside-panel.test.tsx \
  packages/domains/worktrees/src/client/project-wide-scope.test.tsx \
  packages/domains/worktrees/src/client/useConsolidatedGeneralData.test.tsx \
  packages/domains/worktrees/src/client/useConsolidatedGeneralData.poll.test.tsx \
  packages/domains/worktrees/src/client/ProjectGeneralTab.test.tsx \
  packages/domains/test-panel/src/client/TestsTab.test.tsx \
  packages/domains/worktrees/src/client/ProjectGeneralTab.fresh.test.tsx \
  packages/domains/worktrees/src/client/useGitMergeActions.test.tsx \
  packages/domains/worktrees/src/client/CreatePrDialog.test.tsx \
  packages/domains/worktrees/src/client/ProjectPrTab.test.tsx \
  packages/domains/worktrees/src/client/useWithArchivedTasks.test.tsx \
  packages/domains/worktrees/src/client/useGitDiffData.test.tsx \
  packages/domains/worktrees/src/client/useGitDiffSelectionTurns.test.tsx \
  packages/domains/worktrees/src/client/useGitPanelTabs.test.tsx \
  packages/domains/file-editor/src/client/WorkspaceDirPicker.test.tsx \
  packages/domains/settings/src/client/tabs/HubsSettingsTab.test.tsx \
  packages/domains/settings/src/client/settings-reopen.test.ts \
  packages/domains/settings/src/client/useSettingsReopenTab.test.tsx \
  packages/domains/task/src/client/ComputerCard.test.tsx \
  packages/domains/projects/src/client/GeneralTab.test.tsx \
  packages/domains/projects/src/client/ComputersTab.test.tsx \
  packages/domains/projects/src/client/CreateProjectDialog.test.tsx \
  packages/shared/settings-core/src/server/service.test.ts \
  packages/shared/settings-core/src/server/scope.test.ts \
  packages/shared/settings-core/src/shared/registry.test.ts \
  packages/shared/settings-core/src/shared/default-agent.test.ts \
  packages/domains/projects/src/server/project-access.test.ts \
  packages/apps/hub/src/auth-db.test.ts \
  packages/apps/api/src/http/rest-api/agent-hook.test.ts \
  packages/apps/hub/src/agent-hook-relay-consumer.test.ts \
  packages/apps/api/src/http/rest-api/agent-hook-prompt-capture.test.ts \
  packages/apps/app/src/main/agent-hooks/hook-execution.test.ts \
  packages/apps/app/src/main/agent-hooks/hook-roundtrip.test.ts \
  packages/apps/app/src/main/agent-hooks/notify-script-gemini.test.ts \
  packages/apps/app/src/main/agent-hooks/notify-script-output.test.ts \
  packages/apps/app/src/main/agent-hooks/opencode-plugin-behavior.test.ts \
  packages/domains/computer-transport/src/server/exec-proxies.test.ts \
  packages/domains/computer-transport/src/server/exec-proxies-chat.test.ts \
  packages/apps/api/src/host-paths.test.ts \
  packages/apps/api/src/scopes.test.ts \
  packages/apps/api/src/subscription-sharing.test.ts \
  packages/apps/api/src/settings-admin.test.ts \
  packages/apps/api/src/trpc.test.ts \
  packages/shared/trpc-server/src/trpc-transformer.test.ts \
  packages/shared/trpc-server/src/wire-bytes.test.ts \
  packages/shared/trpc-server/src/subscription-security-context.test.ts \
  packages/shared/trpc-server/src/computer-refusal.test.ts \
  packages/shared/trpc-server/src/unknown-scope.test.ts \
  packages/shared/trpc-server/src/api-version.test.ts \
  packages/shared/trpc-server/src/client-api-gate.test.ts \
  packages/shared/trpc-server/src/connection-auth.test.ts \
  packages/domains/hub-auth/src/server/entra.test.ts \
  packages/domains/hub-auth/src/server/password.test.ts

# Swept in 2026-10-22: vitest suites (jsdom / vi.mock) that no runner ran.
run_vitest_files "vitest (swept-in suites)" \
  packages/apps/app/src/main/browser-link-context-menu.test.ts \
  packages/apps/app/src/main/browser-view-keys.test.ts \
  packages/apps/app/src/main/browser-view-nav-focus-guard.test.ts \
  packages/apps/app/src/main/browser-view-park.test.ts \
  packages/apps/app/src/main/floating-global-agent-panel/state-machine.test.ts \
  packages/apps/app/src/preload/browser-link-activation.test.ts \
  packages/apps/app/src/preload/browser-link-task-capture.test.ts \
  packages/apps/app/src/renderer/src/components/ErrorBoundary.test.tsx \
  packages/apps/app/src/renderer/src/components/dialogs/CliInstallDialog.test.tsx \
  packages/domains/automations/src/client/AutomationCard.test.tsx \
  packages/domains/automations/src/client/TaskAutomationsCard.test.tsx \
  packages/domains/file-editor/src/client/useFileEditor.test.ts \
  packages/domains/file-editor/src/client/useWatchedFile.test.ts \
  packages/domains/projects/src/client/TasksGeneralTab.test.tsx \
  packages/domains/task-terminals/src/client/focus-handoff.test.ts \
  packages/domains/task/src/client/TaskDetailDataLoader.test.tsx \
  packages/domains/task/src/client/TaskSettingsPanel.test.tsx \
  packages/domains/task/src/client/createTaskFormDefaults.test.ts \
  packages/domains/task/src/client/usePanelSizes.test.ts \
  packages/domains/task/src/client/layout/strip.test.ts \
  packages/domains/task/src/client/layout/useTaskLayout.test.tsx \
  packages/domains/task/src/client/layout/useLayoutSwitch.test.tsx \
  packages/domains/task/src/client/views/useViewLayout.test.tsx \
  packages/domains/task/src/client/views/viewPanels.test.tsx \
  packages/domains/task/src/client/views/activityFeed.test.ts \
  packages/domains/task/src/client/task-computer-place.test.ts \
  packages/domains/task/src/client/useTaskComputerPlaces.test.tsx \
  packages/domains/task/src/client/DescriptionDialog.test.tsx \
  packages/domains/task/src/client/task-detail/useDescriptionDraft.test.tsx \
  packages/domains/task/src/client/agentPlace.test.tsx \
  packages/domains/task/src/client/TaskRefChip.test.ts \
  packages/domains/task/src/client/views/OrchestratorPanel.test.ts \
  packages/domains/task/src/client/views/hubReports.test.tsx \
  packages/domains/task/src/client/views/hubReports.delta.test.tsx \
  packages/domains/task/src/client/views/useBoardReports.test.tsx \
  packages/domains/task/src/client/views/ViewNotifier.test.tsx \
  packages/domains/task/src/client/layout/layoutDnd.test.ts \
  packages/domains/task/src/client/layout/panelHeaderDrag.test.ts \
  packages/domains/task/src/client/layout/LayoutFlip.test.tsx \
  packages/domains/task/src/client/layout/usePanelCloseRequest.test.tsx \
  packages/domains/task/src/client/layout/PanelHosts.test.tsx \
  packages/domains/task/src/client/layout/usePanelInstanceState.test.tsx \
  packages/domains/task/src/client/layout/header/NewPanelMenu.test.ts \
  packages/domains/task/src/client/layout/header/groups.test.ts \
  packages/domains/task/src/client/layout/header/GroupToggles.test.tsx \
  packages/domains/task/src/client/layout/header/LayoutMenu.test.tsx \
  packages/domains/task/src/client/TaskActionsMenuItems.test.tsx \
  packages/domains/task/src/client/panels/instanceHandles.test.ts \
  packages/domains/task-contracts/src/create-task-draft.test.ts \
  packages/domains/worktrees/src/client/git-diff-store.test.ts \
  packages/domains/worktrees/src/client/git-diff-store.scope.test.tsx \
  packages/domains/worktrees/src/client/git-diff-store.hub.test.tsx \
  packages/shared/diff-view/src/highlight.test.ts \
  packages/shared/diff-view/src/parse-diff.cache.test.ts \
  packages/domains/worktrees/src/shared/worktree-color.test.ts \
  packages/shared/editor/src/milkdown-link-click.test.ts \
  packages/shared/editor/src/milkdown-task-list.test.ts \
  packages/shared/suspense/src/suspense-cache.test.tsx \
  packages/shared/transport/src/client/hubRegistryStore.test.ts \
  packages/shared/transport/src/client/useHubReopen.test.tsx \
  packages/apps/api/src/txns/txns.test.ts

# Floating agent panel placement, optimistic task rows, browser tabs, markdown preview,
# notes toolbar and list moves.
run_vitest_files "vitest (panel, optimistic rows, editor)" \
  packages/apps/app/src/main/floating-global-agent-panel.test.ts \
  packages/domains/tasks/src/client/optimistic-rows.test.ts \
  packages/domains/task-browser/src/client/useBrowserTabs.test.tsx \
  packages/domains/file-editor/src/client/MarkdownSplitView.test.tsx \
  packages/shared/editor/src/EditorToolbar.test.tsx \
  packages/shared/editor/src/milkdown-list-move.test.ts

# tasks-changed refresh: per-subscriber burst coalescing, board row patching, the
# per-task query refresh that defers hidden tabs until they are revealed, the one
# shared panel config, and the first-paint theme cache.
run_vitest_files "vitest (tasks-changed refresh)" \
  packages/shared/notify/src/server/notify-coalescer.test.ts \
  packages/shared/notify/src/server/notify-router.test.ts \
  packages/shared/notify/src/server/board-journal.test.ts \
  packages/domains/tasks/src/client/board-revisions.test.ts \
  packages/domains/tasks/src/client/hub-board-cache.test.ts \
  packages/domains/tasks/src/client/useTasksData.reconnect.test.tsx \
  packages/domains/tasks/src/client/useTasksData.kinds.test.tsx \
  packages/domains/tasks/src/client/TaskMovesPanel.test.tsx \
  packages/domains/tasks/src/client/board-patch.test.ts \
  packages/domains/tasks/src/client/board-load-report.test.ts \
  packages/domains/tasks/src/client/archived-rows.test.ts \
  packages/domains/tasks/src/client/assignee-filter.test.ts \
  packages/domains/task/src/client/taskScopedQueries.test.tsx \
  packages/domains/task/src/client/ComputerListFresh.test.tsx \
  packages/domains/task/src/client/usePanelConfig.test.tsx \
  packages/domains/settings/src/client/theme-cache.test.ts

# Boot idle hydration: hidden task tabs mount their detail page one per idle slice
# (queue order, readiness gating, permanence), and task events that arrive before
# a tab's page is mounted are held for it.
run_vitest_files "vitest (boot idle hydration)" \
  packages/apps/app/src/renderer/src/app-shell/pane-hydration.test.ts \
  packages/apps/app/src/renderer/src/app-shell/startup-progress.test.ts \
  packages/apps/app/src/renderer/src/app-shell/computer-connect-refetch.test.ts \
  packages/domains/sidebar/src/startup-progress-text.test.ts \
  packages/domains/task-terminals/src/client/chat/chat-loading.test.ts \
  packages/domains/task-terminals/src/client/chat/chat-restoration-queue.test.ts \
  packages/domains/task-terminals/src/client/chat/chat-restoration.test.tsx \
  packages/apps/app/src/renderer/src/app-shell/trigger-dedupe.test.ts \
  packages/apps/app/src/renderer/src/lib/bootTimings.test.ts \
  packages/apps/app/src/renderer/src/lib/benignWindowError.test.ts \
  packages/apps/app/src/renderer/src/lib/toastDiagnostics.test.ts \
  packages/domains/task/src/client/taskPaneEvents.test.ts

# The account-role gate (T-15): tRPC + REST + MCP classification and refusals, and the
# hub's open REST routes.
run_vitest_files "vitest (role gate)" \
  packages/apps/api/src/admin-policy.test.ts \
  packages/apps/hub/src/admin-authz.test.ts

# The owner-check classification (T-17): every user procedure marked, exhaustively.
run_vitest_files "vitest (owner checks)" \
  packages/apps/api/src/owner-policy.test.ts \
  packages/apps/api/src/http-owner-policy.test.ts \
  packages/apps/api/src/unattached-owner.test.ts \
  packages/apps/api/src/http/rest-api/agent-hook-owner.test.ts

# The computer is a separate app with its OWN vitest config (node environment, no
# jsdom). Its handler suites — pty/proc/fs/git/project/gh/computer-config — were never
# in this aggregate, so they only ran if someone happened to run the package directly.
# Listing the files under the app's jsdom config is not a substitute:
# `fs.watch({recursive:true})` never delivers there, at any timeout. Run each
# package's own suite instead. Proven on Linux (ubuntu 24.04) before CI ran it: that
# run found proc.kill leaking a shell's children (dash forks a lone command).
# Includes the hub⇄computer round trips (handlers/{proc,fs,chat}-roundtrip.test.ts):
# the real computer handlers wired to the real hub-side transport, so they live in the
# computer, which depends on @slayzone/computer-transport (never the reverse).
run_package_tests packages/apps/computer @slayzone/computer

# The hub-side transport's own suites, under the same node-environment default config.
run_package_tests packages/domains/computer-transport @slayzone/computer-transport

# The computers DOMAIN suite (store, join-tokens, migration) was never registered
# here, so three files' worth of assertions had gone stale unnoticed — the
# migration test was asserting a column list two migrations out of date. Includes
# `project-paths.test.ts`: the hub's MIRROR of computer-reported paths, on the v149
# table that modelled this and was never wired. Pins that a report replaces a
# computer's rows wholesale (a stale row would be trusted by reverse lookup) and that
# `resolve-by-path` still answers from the legacy column during the upgrade window.
run_package_tests packages/domains/computers @slayzone/computers

# hub-auth (node:sqlite, real better-auth) and platform (shell primitives, hook
# installers) have their own vitest configs; platform's runs under plain node (CI's
# Windows job), so it excludes its Electron-node suites, registered with run_harness above.
run_package_tests packages/domains/hub-auth @slayzone/hub-auth
run_package_tests packages/shared/platform @slayzone/platform
# Packages whose own `vitest run` was green but never aggregated (swept in 2026-10-22).
run_package_tests packages/domains/task-artifacts @slayzone/task-artifacts
run_package_tests packages/shared/layout @slayzone/layout
run_package_tests packages/shared/markdown @slayzone/markdown
run_package_tests packages/shared/refs @slayzone/refs
run_package_tests packages/shared/shortcuts @slayzone/shortcuts
run_package_tests packages/shared/ui @slayzone/ui
# Theme presets + the colour converter the mobile app paints with: every preset colour
# must convert (themes.test.ts), and the choice resolution desktop and mobile share.
run_package_tests packages/shared/theme-tokens @slayzone/theme-tokens
# Dates and times in the user's region: the formatters per locale (en-US, en-SE, sv-SE,
# en-GB), the system-region reading and the "Date & time format" choice.
run_package_tests packages/shared/date-format @slayzone/date-format
# The mobile app's React Native components (jest-expo's iOS preset + Testing Library), in
# Node, no simulator. The app's platform-free logic shared with desktop runs in its own
# package's vitest suites.
run_jest_package_tests packages/apps/mobile @slayzone/mobile

# Security headers on every hub response (T-25): the header logic, and the built hub
# through each handler (shell, assets, better-auth, REST, 404, /trpc, /health).
run_harness packages/apps/cli/src/commands/init-path.test.ts
run_harness packages/apps/hub/src/slay-routing.test.ts
run_harness packages/apps/computer/src/handlers/slay.test.ts
run_harness packages/domains/terminal/src/client/useSlayNudge.test.tsx
run_harness packages/domains/settings/src/client/view/hub-tabs.test.ts
run_harness packages/domains/settings/src/client/view/settings-sections.test.ts
run_harness packages/apps/hub/src/security-headers.test.ts
run_harness packages/apps/hub/src/security-headers-served.test.ts

# Break-glass v2 (O-9/O-23): grant over the local socket, one-time redemption, the REST
# allowlist, TTL / end / boot closing, over real hub-auth + app DB; and the computer
# revoke route it uses (hub-auth's account half runs in its package suite).
run_harness packages/apps/hub/src/break-glass.test.ts
run_harness packages/apps/api/src/http/rest-api/hub/computers.test.ts

# Flood limits (T-26): the hub's front-door limits (web-login, break-glass redemption,
# /trpc upgrades). better-auth's limiter and the /computers caps run in their packages.
run_harness packages/apps/hub/src/flood-limits.test.ts
# better-auth /api/auth/* body cap: declared length ≤ 64 KiB (413), chunked refused (411).
run_harness packages/apps/hub/src/auth-body-limit.test.ts
# The hub defaults an unset NODE_ENV to production in its first import.
run_harness packages/apps/hub/src/default-node-env.test.ts

# Web shell sign-in and sign-out through Entra (T-13): the session routes over real
# hub-auth + app DB, and the shell's cookie-only session (hub-auth's web sign-in runs in
# its package suite above).
run_harness packages/apps/hub/src/web-session-routes.test.ts
run_vitest_files "vitest (web shell session, T-13)" \
  packages/apps/web-shell/src/web-session-storage.test.ts \
  packages/apps/web-shell/src/web-session.test.ts \
  packages/apps/web-shell/src/sign-in-error.test.ts \
  packages/apps/web-shell/src/LoginScreen.test.tsx

# Runtime-imports build guard: every module a shipped Node bundle resolves at runtime
# must resolve where it runs. A `require('@slayzone/platform')` Rollup left unbundled
# in out/main failed on every diagnostics retention tick.
run_harness packages/shared/build-guards/runtime-imports.test.ts
# Sidecar dev watcher: rebuild hub/computer bin.cjs on ANY bundled input change,
# incl. inlined workspace server code outside the package's own src/.
run_harness packages/shared/build-guards/watch-inputs.test.ts

# Pull requests: PR phase → task status, merged PR marks the task done, Watch PR, the
# redesigned PR panel (and its reads that show without waiting on gh), since-review.
run_harness packages/domains/task-contracts/src/pr-status.test.ts
run_harness packages/domains/task-contracts/src/pr-merge-done.test.ts
run_harness packages/domains/task/src/server/ops/pr-state.test.ts
run_harness packages/domains/settings/src/client/view/pr-status-mapping.test.ts
run_harness packages/domains/worktrees/src/server/pr-status-sync.test.ts
run_harness packages/domains/worktrees/src/server/gh-pr-detail.test.ts
run_harness packages/domains/worktrees/src/server/gh-health.test.ts
run_harness packages/domains/worktrees/src/server/review-gh-computer.test.ts
run_harness packages/domains/worktrees/src/server/reviews-router.test.ts
run_harness packages/domains/worktrees/src/server/pr-merge-done.test.ts
run_harness packages/domains/worktrees/src/server/pr-merge-done-gh.test.ts
run_harness packages/domains/worktrees/src/server/pr-merge-done-router.test.ts
run_harness packages/domains/worktrees/src/server/pr-merge-done-store.test.ts
run_harness packages/domains/worktrees/src/server/pr-merge-done-watcher.test.ts
run_harness packages/domains/worktrees/src/server/pr-watch.test.ts
run_harness packages/domains/worktrees/src/server/pr-watch-gh.test.ts
run_harness packages/domains/worktrees/src/server/pr-watch-store.test.ts
run_harness packages/domains/worktrees/src/client/pr-view/pr-view-model.test.ts
run_harness packages/domains/worktrees/src/client/branch-pr-poll.test.ts
run_harness packages/domains/worktrees/src/client/reviews/gh-computer-choice.test.ts
run_vitest_files 'pull requests: PR panel, chip, Watch PR, since review, Reviews reads' \
  packages/domains/worktrees/src/client/pr-view/PrHeader.test.tsx \
  packages/domains/worktrees/src/client/pr-view/PrViewHubFeatures.test.tsx \
  packages/domains/worktrees/src/client/pr-view/SinceReview.test.tsx \
  packages/domains/worktrees/src/client/pr-view/WatchPrToggle.test.tsx \
  packages/domains/worktrees/src/client/pr-view/usePrView.speed.test.tsx \
  packages/domains/worktrees/src/client/TaskPrChip.speed.test.tsx \
  packages/domains/worktrees/src/client/usePullRequestTab.speed.test.tsx \
  packages/domains/worktrees/src/client/useBranchPr.poll.test.tsx \
  packages/domains/worktrees/src/client/reviews/useReviewPrs.test.tsx \
  packages/domains/worktrees/src/client/LinkWorktreeDialog.test.tsx \
  packages/domains/tasks/src/client/TaskPrStateChip.test.tsx \
  packages/domains/task/src/client/views/acrossHubs.test.tsx \
  packages/domains/task/src/client/views/acrossHubs.kinds.test.tsx \
  packages/shared/diff-view/src/DiffView.line-after.test.tsx

# Tasks: estimates, completing open subtasks with the parent, Mark read, the Portal panel,
# view panel drag and drop, moves to another hub's project.
run_harness packages/domains/projects-contracts/src/estimates.test.ts
run_harness packages/domains/task-contracts/src/complete-subtasks.test.ts
run_harness packages/domains/task/src/client/completeOpenSubtasks.test.ts
run_harness packages/domains/task/src/client/layout/layoutRoot.test.ts
run_harness packages/domains/projects-contracts/src/project-ref.test.ts
run_harness packages/domains/tasks/src/client/cross-hub-moves.test.ts
run_harness packages/apps/api/src/http/owner-scope-project-ref.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/worktree.test.ts
run_vitest_files 'tasks: estimates, Complete dialog, Back to Todo, places, projects on other hubs' \
  packages/domains/task/src/client/EstimateCard.test.tsx \
  packages/domains/tasks/src/client/TaskEstimate.test.tsx \
  packages/domains/task/src/client/CompleteTaskDialog.test.tsx \
  packages/domains/task/src/client/layout/header/BackToTodoButton.test.tsx \
  packages/domains/task/src/client/places.test.tsx \
  packages/domains/task/src/client/useOtherHubProjects.test.tsx

# Sidebar: project folders per space, separators in the space switcher, Slay Mode queue
# and footer pins.
run_harness packages/domains/tabs-state/src/project-folders.test.ts
run_harness packages/domains/tabs-state/src/project-folders-store.test.ts
run_harness packages/domains/tabs-state/src/space-separators.test.ts
run_harness packages/domains/sidebar/src/spaces/separator-drop.test.ts
run_harness packages/domains/tabs-state/src/slay-mode.test.ts
run_harness packages/domains/task/src/client/slay-mode/slayModeStore.test.ts
run_harness packages/domains/task/src/client/unfocus/cycleTasks.test.ts
run_vitest_files 'rules: sort rules edited, quick changes all land' \
  packages/domains/task/src/client/rules/SortRules.test.tsx
run_harness packages/domains/tabs-state/src/footer-pins.test.ts
run_vitest_files 'sidebar: space switcher separators' \
  packages/domains/sidebar/src/spaces/SpaceGap.test.tsx

# Browser panel (wheel zoom, bounds after overlay + task switch), chat (fenced chat
# reopen loop, Claude removal check, superseded copy of a moved chat), voice resampling,
# hub reconnect after the host wakes.
run_harness packages/domains/task-browser/src/client/site-zoom.test.ts
run_harness packages/domains/task-terminals/src/client/chat/chat-open-waiting.test.ts
run_harness packages/domains/terminal/src/server/agents/claude-removal-check.test.ts
run_harness packages/apps/hub/src/computer-superseded-copy.test.ts
run_harness packages/domains/voice/src/shared/resample.test.ts
run_harness packages/shared/transport/src/client/hostResume.test.ts
run_vitest_files 'browser panel bounds after overlay + task switch' \
  packages/domains/task-browser/src/client/useBrowserViewBounds.test.tsx

# Hub feature gates (api-compat newClient): no call to a procedure an older hub lacks.
run_vitest_files 'hub feature gates: triage, artifact links, agent pause' \
  packages/domains/tasks/src/client/triage/useTriageAction.test.tsx \
  packages/domains/task-artifacts/src/client/useArtifacts.links-gate.test.tsx \
  packages/domains/task/src/client/useAgentPause.test.tsx

# e2e: a private Xvfb when Linux has no display (fixtures/virtual-display.ts).
run_harness packages/apps/app/e2e/fixtures/virtual-display.test.ts

# Rest (Slay Mode breaks): calendar rules, the meter, the Pomodoro clock, break picking, the state.
run_harness packages/domains/rest/src/shared/calendar.test.ts
run_harness packages/domains/rest/src/shared/meter.test.ts
run_harness packages/domains/rest/src/shared/pomodoro.test.ts
run_harness packages/domains/rest/src/shared/pick-break.test.ts
run_harness packages/domains/rest/src/shared/rest-state.test.ts
run_harness packages/domains/rest/src/shared/parse.test.ts
run_harness packages/domains/rest/src/shared/simulate.test.ts
run_harness packages/domains/rest/src/shared/log.test.ts
run_harness packages/domains/rest/src/server/rest-router.test.ts
run_harness packages/domains/rest/src/server/calendar-router.test.ts
run_harness packages/domains/task/src/client/slay-mode/restLogger.test.ts
run_harness packages/domains/task/src/client/slay-mode/restLabels.test.ts
run_harness packages/domains/task/src/client/slay-mode/slayModeVictoryRules.test.ts

# Everything registered above runs here, in concurrent lanes (see runners.sh): the node
# harness runs, ONE vitest run over every run_vitest_files group, and the package runs.
# Slay Mode (layout, smart queue, messages to agents, guide, tips, toasts), snooze until
# other tasks reach a state, blocker waits, task paths over REST, federation.
run_harness packages/apps/api/src/http/rest-api/federation.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/paths.test.ts
run_harness packages/apps/api/src/http/rest-api/tasks/snooze.test.ts
run_harness packages/apps/cli/src/federation.test.ts
run_harness packages/apps/cli/test/snooze-rest.test.ts
run_harness packages/domains/tabs-state/src/slay-mode-layout.test.ts
run_harness packages/domains/tabs-state/src/slay-mode-smart.test.ts
run_harness packages/domains/task/src/client/snooze-describe.test.ts
run_harness packages/domains/task/src/client/slay-mode/slayModeGuidePages.test.ts
run_harness packages/domains/task/src/client/slay-mode/slayModeMessages.test.ts
run_harness packages/domains/task/src/client/slay-mode/slayModeSlide.test.ts
run_harness packages/domains/task/src/client/slay-mode/slayModeToast.test.ts
run_harness packages/domains/task/src/server/agent-message-router.test.ts
run_harness packages/domains/task/src/server/blocker-waits.test.ts
run_harness packages/domains/task/src/server/new-task-needs-you.test.ts
run_harness packages/domains/task/src/server/snooze-ends-on-turn.test.ts
run_harness packages/domains/task/src/server/smart-queue-fields.test.ts
run_harness packages/domains/task-contracts/src/blocker-wait.test.ts
run_harness packages/domains/task-contracts/src/watch-state.test.ts
run_harness packages/shared/db-migrations/src/v248-task-snooze-wake-on-migration.test.ts
run_harness packages/shared/db-migrations/src/v249-blocker-waits-migration.test.ts
run_harness packages/shared/db-migrations/src/v251-blocked-until-migration.test.ts
run_harness packages/shared/db-migrations/src/v252-task-untouched-migration.test.ts
run_harness packages/shared/db-migrations/src/v254-smart-queue-migration.test.ts
run_harness packages/shared/db-migrations/src/v257-slay-mode-events-fence-migration.test.ts
run_harness packages/shared/db-migrations/src/v259-snooze-waits-to-blockers-migration.test.ts
run_harness packages/shared/workflow/src/columns.cache.test.ts
run_vitest_files 'Slay Mode + snooze: Blocked dialog, watch state, tips, messages hook, stable app refs' \
  packages/apps/app/src/renderer/src/app-shell/AppRefs.stable.test.tsx \
  packages/domains/task/src/client/BlockedDialog.test.tsx \
  packages/domains/task/src/client/slay-mode/TaskFieldDialog.test.tsx \
  packages/domains/task/src/client/slay-mode/slayModeMessages.hook.test.tsx \
  packages/domains/task/src/client/slay-mode/SlayModeTip.test.tsx \
  packages/domains/task/src/client/WatchStateSelect.test.tsx \
  packages/domains/task/src/client/keysAbove.test.ts \
  packages/domains/task/src/client/taskPageFocus.test.ts \
  packages/domains/task/src/client/slay-mode/SlayModeView.focus.test.tsx

# Needs you rules (which tasks need you), Back to Todo, the auto-move on a real turn
# (v270), blocked_now (v269); Slay Mode: header buttons, triage from the queue, Refine.
run_harness packages/domains/task-contracts/src/needs-you-rules.test.ts
run_harness packages/domains/task-contracts/src/back-to-todo.test.ts
run_harness packages/domains/task-contracts/src/refine.test.ts
run_harness packages/domains/projects-contracts/src/task-automation.test.ts
run_harness packages/shared/workflow/src/todo-status.test.ts
run_harness packages/shared/db-migrations/src/v269-task-blocked-now-migration.test.ts
run_harness packages/shared/db-migrations/src/v270-auto-move-on-start-migration.test.ts
run_vitest_files 'Needs you rules page; Slay Mode header buttons, triage from the queue, Refine' \
  packages/domains/task/src/client/needs-you/NeedsYouSettingsPage.test.tsx \
  packages/domains/task/src/client/needs-you/useNeedsYouRules.test.tsx \
  packages/domains/task/src/client/slay-mode/SlayModeHeaderButtonsEditor.test.tsx \
  packages/domains/task/src/client/slay-mode/SlayModeTaskActions.test.tsx \
  packages/domains/task/src/client/slay-mode/SlayModeTriageTaskActions.test.tsx \
  packages/domains/task/src/client/slay-mode/triageFromQueue.test.ts \
  packages/domains/task/src/client/slay-mode/SlayModeRefine.test.tsx \
  packages/domains/task/src/client/taskChangeUndo.test.ts
# Agents: the settled flag (no loader flips on open, reload or a Slay Mode move).
run_vitest_files 'agents: settled flag' packages/domains/terminal/src/client/settled-flag.test.tsx

run_suites

# Every test file in every package must be run or skipped above, file by file or as
# part of a package run. Without this, 75 test files had drifted out of every runner
# (and most out of typecheck too) and rotted unnoticed.
# shellcheck disable=SC2046
require_registered $(find packages -mindepth 2 -maxdepth 2 -type d | sort)

print_summary
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi

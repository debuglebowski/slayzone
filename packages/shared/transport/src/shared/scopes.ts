/**
 * Capability scopes for the tRPC API — what a session class other than `full`
 * may reach.
 *
 * WHY THIS EXISTS: exposing a web UI means a browser session that is NOT the
 * desktop app, NOT the CLI, and NOT a co-located `slay` — reached over the
 * internet, holding a weaker credential than everything that exists today. A
 * scoped session must not be able to read provider API keys, execute arbitrary
 * shell commands, touch the filesystem sandbox, or mint a computer credential,
 * even while it CAN start and steer task-bound chat agents.
 *
 * THIS FILE IS A SECURITY DOCUMENT, not just data. A reviewer should be able to
 * read `SCOPE_POLICY` top to bottom and know exactly what the web can do. Keep
 * entries grouped by router, keep the router-level comments, and do not let this
 * rot into a diff nobody reads.
 *
 * WHY AN EXPLICIT ALLOWLIST, NOT `.meta()` OR PER-ROUTER DEFAULTS:
 *   - `.meta()` is typed `TMeta | undefined` — an un-annotated procedure yields
 *     `undefined`, which can be MADE to deny at runtime, but nothing forces a
 *     new procedure to carry `.meta()` at authoring time. The failure is
 *     invisible until the UI 403s in production.
 *   - Per-router defaults don't work here: `pty` alone spans `onData` (must be
 *     readable) and `create` (must never be reachable), so you end up with
 *     per-procedure overrides inside the router anyway, with extra indirection.
 *   - An explicit flat map, cross-checked against the live router in
 *     `scopes.test.ts`, gives fail-closed TWICE: an unknown path is `FORBIDDEN`
 *     at runtime (see `trpc.ts`), and a procedure added without being classified
 *     fails CI by name (`scopes.test.ts`'s exhaustiveness check). That second
 *     property is the one `.meta()` cannot give — nothing else in this codebase
 *     forces a future PR to make a security decision before merging.
 *
 * NO ROUTER IMPORTS HERE, deliberately. This file must stay pure data + the
 * vocabulary comments — `server/scopes.test.ts` is where the coupling to the live
 * `appRouter` happens, in a test, not in production code. Being pure is also
 * why it lives in `shared/`: the server gate (`server/trpc.ts`) and the client
 * capability check (`client/hubCapabilities.ts`) both import it, and the client
 * must not import server code.
 *
 * @module transport/shared/scopes
 */

/**
 * The scope vocabulary ({@link Scope}: full / read / tasks / agent) lives in
 * `@slayzone/trpc-server` (`scope.ts`), next to the gate that reads it and the
 * `TrpcContext` principal that carries it. Re-exported here unchanged.
 */
import type { Scope } from '@slayzone/trpc-server'

export type { Scope }

/**
 * Every scope a principal may hold. `full` implies every other scope (checked
 * first in the gate, see `trpc.ts`), so a `full` principal never needs the
 * other three listed — but a scoped (non-`full`) principal's `scopes` array may
 * list more than one, e.g. `['read', 'tasks', 'agent']` for a typical web login.
 */
export type PrincipalScope = Scope

/**
 * A procedure's classification — every {@link Scope} PLUS `never`. `never` is
 * not something a principal can hold; it exists only as a policy VALUE, so a
 * procedure can be explicitly marked unreachable by any scoped session rather
 * than merely absent from the map (see `SCOPE_POLICY`'s docstring for why that
 * distinction is load-bearing for the exhaustiveness test).
 */
export type ProcedureScope = Scope | 'never'

/**
 * Per-procedure minimum admitting scope, keyed by the SAME dotted path
 * `appRouter._def.procedures` uses (`<router>.<procedure>`, nested routers
 * flatten fully — e.g. `chat.queue.clear`).
 *
 * `never` is a DELIBERATE entry, not an absence — it is what lets
 * `scopes.test.ts` assert every live path was actually considered, rather than
 * merely "not yet granted". A path missing from this map entirely is refused by
 * the runtime gate (fail-closed) AND fails the exhaustiveness test (fail-loud) —
 * see `trpc.ts` and `scopes.test.ts`.
 *
 * ── pty: "speak to an existing session", never "choose what runs" ──────────
 * Granted (`agent`): write/submit/interrupt/resize/touch/prioritize, every read
 * (getBuffer*, exists, list, getState, sessionList, sessionGetState, chatList,
 * clearBuffer, ackEnsureAlive) and every `on*` subscription.
 * Denied (`never`): `create` (takes `anyInput` — an UNVALIDATED spawn spec, not
 * admitted even narrowed), `kill`, `killTask`, `pauseTask`, `setShellOverride`, `setTheme`,
 * `validate`, `warmSetProjectTabCounts`, every `agents*` procedure, and every
 * `test*` procedure.
 *
 * WRITTEN DOWN, NOT DISCOVERED LATER: `pty.onData` (and `chat.onEvent`) can now
 * take an optional `sessionIds`/`tabIds` filter (terminal's pty-router.ts / chat-router.ts)
 * that drops non-matching events server-side — but the filter is OPT-IN. A
 * caller (any caller, any scope, `agent` included) that subscribes with no
 * filter still receives every byte of every live session on the hub, exactly
 * as before the filter existed. So `agent`/`read` granting this subscription is
 * necessarily a grant to "every terminal on the hub" until the WEB CLIENT
 * itself always passes `sessionIds` scoped to what that session's user may
 * see — the scope system has no way to enforce that from the server side,
 * since the filter is a bandwidth optimization, not an authorization boundary.
 *
 * ── chat: the same split, applied to its own create-shaped procedures ──────
 * Every granted chat operation carrying launch options resolves them server-side:
 * only a stored, enabled chat tab of the authorized task may run, in that task's
 * stored folder with its stored flags. The resolved folder is owner-checked too;
 * the computer placement gate and computer filesystem sandbox still apply.
 * `reset` / `abortAndPop` take `chatCreateOpts` — an
 * attacker-chosen `mode` + `cwd` (+ optional provider-flag override) that
 * either creates a fresh session or re-creates one with different parameters.
 * That is the identical risk class to `pty.create`, so both are `never`
 * despite chat otherwise being granted wholesale. `kill` / `remove` / `hibernate` take only a
 * `tabId` (no mode/cwd choice) but are denied FOR SYMMETRY with `pty.kill`:
 * ending the host process is reserved for `full`; steering the agent already
 * running in it and starting task-bound chat agents is what `agent` scope is for.
 * Runtime-setting changes on an
 * existing session (`setMode`, `setModel`, `setEffort`, `setFastMode`,
 * `setCollaboration`) stay granted — no cwd/binary choice involved.
 *
 * ── fileEditor: one task's own folders (`files`) ──────────────────────────────
 * Granted (`files`): read/list/search/watch/gitStatus and write/create/rename/
 * delete/copy — ONLY together with `task-file-confinement.ts` (`@slayzone/api`),
 * which, for every non-`full` caller, requires a `taskId` (no `computerId` /
 * `projectId`) and a `rootPath` under that task's worktree, base dir, project path
 * or a placement of its project. The owner gate alone would admit a path inside
 * nobody's project (`HUB_WIDE`, e.g. `~/.ssh`); the confinement is what refuses it.
 * Denied (`never`): `showInFinder` (opens the HOST's file manager) and `copyIn`
 * (reads an arbitrary absolute `absoluteSrc` on the host, outside any root).
 *
 * ── computers: visibility-filtered reads only ───────────────────────────────
 * `list` / `resolveTaskComputer` / `onStatusChange` are granted as `read` — a
 * web client cannot render a task without showing which computer it runs on,
 * and these are filtered in the STORE by `computers/server/visibility.ts`
 * before scopes ever see them, so a scoped session sees exactly what its user
 * may see. Every mutation is `never`, INCLUDING `setTaskComputer` /
 * `setProjectDefaultComputer` — binding a task to a computer is choosing WHERE
 * CODE RUNS (`visibility.ts` calls this out explicitly as code execution in
 * that account), which is a materially different action from watching and
 * steering an agent that is already placed.
 *
 * ── granted wholesale (the collaborative CRUD surface) ─────────────────────
 * `task.*`, `projects.*`, `projectGroups.*`, `tags.*`, `artifacts.*`,
 * `taskTerminals.*` → `tasks`. `chat.*` (minus host-only procedures) → `agent`.
 * `agentPrompts.list/onChanged`, `agentSessions.list/onChanged`,
 * `agentTurns.list/onChanged`, `history.*`, `usageAnalytics.*`,
 * `agentLifecycle.onEvent`, `notify.onTasksChanged` → `read`.
 * `task.testRecordPendingSpawn` is carved out to `never` (a test hook, not part
 * of the CRUD surface it happens to live in), and so is `task.startMainAgent`: it
 * can start terminal agents, including shells and custom commands. Those stay
 * behind the `pty.create` boundary. `chat.start` admits only a server-resolved,
 * enabled chat-provider launch with the authorized task's stored configuration.
 *
 * ── granted narrowly (settings) ─────────────────────────────────────────────
 * `settings.getEffectiveTheme` / `getThemeSource` / `onThemeChanged` /
 * `setTheme` → `read`. A browser needs to render the correct light/dark theme.
 * `settings.get` / `getAll` → `read` (#164): the renderer keeps its own UI state
 * there (view state, layout, filters). Since T-16 a `user` key reads the caller's
 * own row, an `internal` key (integration credentials) is never served, and a
 * project-keyed hub key is cut by the owner policy — what is left is the caller's
 * own state plus hub-wide config any full session of that user reads anyway.
 * `settings.set` → `tasks`, PER KEY: the hub-wide keys include what the hub RUNS
 * (`test_profiles`, `default_agent_id`, worktree copy paths), and this gate is
 * per procedure, so `settingsWriteProcedure` (`@slayzone/settings-core/server`) refuses a
 * scoped session every key but its own (`user`) ones, whatever its account's role.
 *
 * ── warm pool: `pty.warmSetProjectTabCounts` is `never` ──────────────────────
 * It makes the hub spawn a warm shell per project, which exists only to make
 * `pty.create` instant — and no scoped session can call `pty.create`. The client
 * learns its scopes from `hub.describe` and does not push it (`hubAllows`).
 *
 * ── app version: `app.meta.getVersion` → `read` ──────────────────────────────
 * The same `appGetVersion()` value `hub.describe` already serves every caller,
 * logged in or not — granting it reveals nothing new.
 *
 * ── hub-wide event buses: `never`, and the client skips them ─────────────────
 * `app.auth.onCallback` and `telemetry.onIpcEvent` each fan out ONE process-wide
 * emitter to every subscriber, with no notion of who the caller is: the first is
 * the fork's GitHub OAuth deep-link (`slayzone://`) callback — a subscriber gets
 * every sign-in code the host receives; the second is the desktop main process's
 * IPC telemetry — everything any desktop user does. Neither can be narrowed to the
 * caller, so neither is granted; the web client checks `hubAllows` and does not
 * subscribe (`ConvexAuthBridge`, `startIpcTelemetryBridge`).
 *
 * ── denied wholesale (infra, danger, or simply out of Phase-1 scope) ───────
 * Every procedure in `app` (native window/browser-panel/floating-agent/webview
 * control — nothing here is meaningful from a browser tab; minus `getVersion`
 * above), `aiConfig`
 * (provider API keys), `integrations` (credential-store backed), `worktrees`
 * (git mutations + `mergeWithAI`/`analyzeConflict`), `processes`, `automations`,
 * `menu`, `workspace` (includes `setAllowedRoots` — mutates the fs sandbox
 * itself), `testPanel`, `diagnostics`,
 * `feedback`, `notify` (minus the one exception above), `telemetry`, `template`,
 * `hub` (minus `describe`, which is reachable regardless — see below).
 *
 * `hub.describe` is built on `openProcedure` (see `trpc.ts`), so it never
 * reaches the scope gate at all — it is listed here as `read` only so the
 * exhaustiveness test has an entry for every live path, not because the value
 * is ever consulted for it.
 */
export const SCOPE_POLICY: Record<string, ProcedureScope> = {
  'agentLifecycle.onEvent': 'read',
  'agentPrompts.list': 'read',
  'agentPrompts.onChanged': 'read',
  'agentSessions.list': 'read',
  'agentSessions.forTab': 'read',
  'agentSessions.onChanged': 'read',
  'agentSessions.current': 'read',
  'agentSessions.recordDetected': 'tasks',
  'agentSessions.testLedger': 'never',
  'agentTurns.list': 'read',
  'agentTurns.onChanged': 'read',
  'aiConfig.checkSlayConfigured': 'never',
  'aiConfig.checkSyncStatus': 'never',
  'aiConfig.createComputerFile': 'never',
  'aiConfig.createItem': 'never',
  'aiConfig.deleteComputerFile': 'never',
  'aiConfig.deleteContextFile': 'never',
  'aiConfig.deleteItem': 'never',
  'aiConfig.discoverComputerMcpConfigs': 'never',
  'aiConfig.discoverContextFiles': 'never',
  'aiConfig.discoverMcpConfigs': 'never',
  'aiConfig.getComputerFiles': 'never',
  'aiConfig.getContextTree': 'never',
  'aiConfig.getExpectedSkillContent': 'never',
  'aiConfig.getItem': 'never',
  'aiConfig.getLibraryInstructions': 'never',
  'aiConfig.getProjectInstructionVariant': 'never',
  'aiConfig.getProjectProviders': 'never',
  'aiConfig.getProjectSkillsStatus': 'never',
  'aiConfig.getProjectStaleSkillCount': 'never',
  'aiConfig.getProjectsStaleSkillCounts': 'never',
  'aiConfig.getRootInstructions': 'never',
  'aiConfig.listInstructionVariants': 'never',
  'aiConfig.listItems': 'never',
  'aiConfig.listProjectSelections': 'never',
  'aiConfig.listProviders': 'never',
  'aiConfig.loadLibraryItem': 'never',
  'aiConfig.marketplace.addRegistry': 'never',
  'aiConfig.marketplace.checkUpdates': 'never',
  'aiConfig.marketplace.ensureFresh': 'never',
  'aiConfig.marketplace.installSkill': 'never',
  'aiConfig.marketplace.listEntries': 'never',
  'aiConfig.marketplace.listRegistries': 'never',
  'aiConfig.marketplace.refreshAll': 'never',
  'aiConfig.marketplace.refreshRegistry': 'never',
  'aiConfig.marketplace.removeRegistry': 'never',
  'aiConfig.marketplace.toggleRegistry': 'never',
  'aiConfig.marketplace.unlinkSkill': 'never',
  'aiConfig.marketplace.updateSkill': 'never',
  'aiConfig.needsSync': 'never',
  'aiConfig.pullProviderInstructions': 'never',
  'aiConfig.pullProviderSkill': 'never',
  'aiConfig.pushProviderInstructions': 'never',
  'aiConfig.readContextFile': 'never',
  'aiConfig.readProviderInstructions': 'never',
  'aiConfig.readProviderSkill': 'never',
  'aiConfig.reconcileProjectSkills': 'never',
  'aiConfig.removeComputerMcpServer': 'never',
  'aiConfig.removeMcpServer': 'never',
  'aiConfig.removeProjectSelection': 'never',
  'aiConfig.renameContextFile': 'never',
  'aiConfig.saveInstructionsContent': 'never',
  'aiConfig.saveLibraryInstructions': 'never',
  'aiConfig.saveRootInstructions': 'never',
  'aiConfig.setProjectInstructionVariant': 'never',
  'aiConfig.setProjectProviders': 'never',
  'aiConfig.setProjectSelection': 'never',
  'aiConfig.setupSlay': 'never',
  'aiConfig.syncAll': 'never',
  'aiConfig.syncLinkedFile': 'never',
  'aiConfig.toggleProvider': 'never',
  'aiConfig.unlinkFile': 'never',
  'aiConfig.updateItem': 'never',
  'aiConfig.writeComputerMcpServer': 'never',
  'aiConfig.writeComputerSkill': 'never',
  'aiConfig.writeContextFile': 'never',
  'aiConfig.writeMcpServer': 'never',
  'app.auth.githubSystemSignIn': 'never',
  'app.auth.onCallback': 'never',
  'app.backup.create': 'never',
  'app.backup.delete': 'never',
  'app.backup.getSettings': 'never',
  'app.backup.list': 'never',
  'app.backup.rename': 'never',
  'app.backup.restore': 'never',
  'app.backup.restoreStatus': 'never',
  'app.backup.revealInFinder': 'never',
  'app.backup.setSettings': 'never',
  'app.browserRelay.engaged': 'never',
  'app.browserRelay.present': 'never',
  'app.browserRelay.progress': 'never',
  'app.browserRelay.reply': 'never',
  'app.browserRelay.serve': 'never',
  'app.browserRelay.sync': 'never',
  'app.clipboard.hasFiles': 'never',
  'app.clipboard.readFilePaths': 'never',
  'app.clipboard.writeFilePaths': 'never',
  'app.dialog.showOpenDialog': 'never',
  'app.exportImport.exportAll': 'never',
  'app.exportImport.exportProject': 'never',
  'app.exportImport.import': 'never',
  'app.exportImport.testExportAllToPath': 'never',
  'app.exportImport.testExportProjectToPath': 'never',
  'app.exportImport.testImportFromPath': 'never',
  'app.exportImport.testSetTaskParent': 'never',
  'app.feedback.addMessage': 'never',
  'app.feedback.createThread': 'never',
  'app.feedback.deleteThread': 'never',
  'app.feedback.getMessages': 'never',
  'app.feedback.listThreads': 'never',
  'app.feedback.updateThreadDiscordId': 'never',
  'app.files.pathExists': 'never',
  'app.files.saveTempImage': 'never',
  'app.floatingAgent.detach': 'never',
  'app.floatingAgent.getConfig': 'never',
  'app.floatingAgent.getSession': 'never',
  'app.floatingAgent.getState': 'never',
  'app.floatingAgent.onCollapseChanged': 'never',
  'app.floatingAgent.onSessionChanged': 'never',
  'app.floatingAgent.onState': 'never',
  'app.floatingAgent.reattach': 'never',
  'app.floatingAgent.resetSize': 'never',
  'app.floatingAgent.setEnabled': 'never',
  'app.floatingAgent.setPanelOpen': 'never',
  'app.floatingAgent.setSessionId': 'never',
  'app.floatingAgent.toggleCollapse': 'never',
  'app.leaderboard.getLocalStats': 'never',
  'app.meta.adjustZoom': 'never',
  'app.meta.checkCliInstalled': 'never',
  'app.meta.checkForUpdates': 'never',
  'app.meta.getProtocolClientStatus': 'never',
  'app.meta.getRendererZoomFactor': 'never',
  'app.meta.getSidecarStatus': 'never',
  'app.meta.getTrpcPort': 'never',
  'app.meta.getVersion': 'read',
  'app.meta.getZoomFactor': 'never',
  'app.meta.installCli': 'never',
  'app.meta.isLoopModeEnabled': 'never',
  'app.meta.isTestsPanelEnabled': 'never',
  'app.meta.restartForUpdate': 'never',
  'app.meta.revealSidecarLog': 'never',
  'app.meta.setLabFlag': 'never',
  'app.shell.openExternal': 'never',
  'app.shell.openPath': 'never',
  'app.shortcuts.changed': 'never',
  'app.taskWindows.claimAndCloseOther': 'never',
  'app.taskWindows.claimPanel': 'never',
  'app.taskWindows.claimSession': 'never',
  'app.taskWindows.close': 'never',
  'app.taskWindows.getOwnership': 'never',
  'app.taskWindows.getPrimaryActive': 'never',
  'app.taskWindows.getWindowId': 'never',
  'app.taskWindows.list': 'never',
  'app.taskWindows.onListChanged': 'never',
  'app.taskWindows.onOwnershipChanged': 'never',
  'app.taskWindows.onPanelCloseRequest': 'never',
  'app.taskWindows.onPanelsReleasedOnClose': 'never',
  'app.taskWindows.onPrimaryActiveChanged': 'never',
  'app.taskWindows.open': 'never',
  'app.taskWindows.releaseAllForTask': 'never',
  'app.taskWindows.releasePanel': 'never',
  'app.taskWindows.setPrimaryActive': 'never',
  'app.usage.fetch': 'never',
  'app.usage.test': 'never',
  'app.window.close': 'never',
  'app.window.focusRenderer': 'never',
  'app.window.getContentBounds': 'never',
  'app.window.getDisplayScaleFactor': 'never',
  'app.window.raise': 'never',
  'app.window.setTrafficLightPosition': 'never',
  'app.window.setWindowButtonVisibility': 'never',
  'artifacts.cleanupTask': 'tasks',
  'artifacts.create': 'tasks',
  'artifacts.delete': 'tasks',
  'artifacts.foldersCreate': 'tasks',
  'artifacts.foldersDelete': 'tasks',
  'artifacts.foldersGetByTask': 'tasks',
  'artifacts.foldersGetOrCreateByName': 'tasks',
  'artifacts.foldersReorder': 'tasks',
  'artifacts.foldersUpdate': 'tasks',
  'artifacts.get': 'tasks',
  'artifacts.resolveRef': 'tasks',
  'artifacts.getByTask': 'tasks',
  'artifacts.getFilePath': 'tasks',
  'artifacts.getMtime': 'tasks',
  'artifacts.listArchive': 'tasks',
  'artifacts.moveClearStaging': 'tasks',
  'artifacts.moveManifest': 'tasks',
  'artifacts.moveMissing': 'tasks',
  'artifacts.moveRead': 'tasks',
  'artifacts.moveWrite': 'tasks',
  'artifacts.onContentChanged': 'tasks',
  'artifacts.copy': 'tasks',
  'artifacts.deleteView': 'tasks',
  'artifacts.move': 'tasks',
  'artifacts.linksByTask': 'tasks',
  'artifacts.link': 'tasks',
  'artifacts.unlink': 'tasks',
  'artifacts.pasteFiles': 'tasks',
  'artifacts.readBytesChunk': 'tasks',
  'artifacts.readBase64': 'tasks',
  'artifacts.readContent': 'tasks',
  'artifacts.readText': 'tasks',
  'artifacts.reorder': 'tasks',
  'artifacts.update': 'tasks',
  'artifacts.upload': 'tasks',
  'artifacts.uploadBlob': 'tasks',
  'artifacts.uploadChatChunk': 'tasks',
  'artifacts.uploadDir': 'tasks',
  'artifacts.viewOwner': 'tasks',
  'artifacts.versionsCreate': 'tasks',
  'artifacts.versionsDiff': 'tasks',
  'artifacts.versionsList': 'tasks',
  'artifacts.versionsPrune': 'tasks',
  'artifacts.versionsRead': 'tasks',
  'artifacts.versionsRename': 'tasks',
  'artifacts.versionsSetCurrent': 'tasks',
  'automations.clearRuns': 'never',
  'automations.create': 'never',
  'automations.delete': 'never',
  'automations.get': 'never',
  'automations.resolveRef': 'never',
  'automations.getByProject': 'never',
  'automations.getRuns': 'never',
  'automations.onChanged': 'never',
  'automations.reorder': 'never',
  'automations.runManual': 'never',
  'automations.toggle': 'never',
  'automations.update': 'never',
  'chat.abortAndPop': 'never',
  'chat.backgroundCommandTask': 'agent',
  'chat.bumpAutocompleteUsage': 'agent',
  'chat.commandTaskOutput': 'agent',
  'chat.continueInChat': 'never',
  'chat.continueInTerminal': 'never',
  'chat.conversationPreview': 'agent',
  // Answers the agent's plan prompt, like `respondPermission`.
  'chat.decidePlan': 'agent',
  'chat.fork': 'never',
  'chat.getAutoEligibility': 'agent',
  'chat.getAutocompleteUsage': 'agent',
  'chat.getBufferSince': 'agent',
  'chat.getCliCommandDetails': 'agent',
  'chat.getCliSnapshot': 'agent',
  'chat.getCollaboration': 'agent',
  'chat.getEffort': 'agent',
  'chat.getFastMode': 'agent',
  'chat.getInfo': 'agent',
  'chat.getMode': 'agent',
  'chat.getModel': 'agent',
  'chat.getModels': 'agent',
  'chat.getReplay': 'agent',
  'chat.readBlob': 'agent',
  'chat.hydrate': 'agent',
  'chat.inspectPermissions': 'agent',
  'chat.interrupt': 'agent',
  'chat.kill': 'never',
  // Pause: ends the host process (resumable), so reserved for `full` as chat.kill is.
  'chat.hibernate': 'never',
  // Restarts the host process in the new folder (stops its work), as chat.restart.
  'chat.moveNow': 'never',
  'chat.listAgents': 'agent',
  'chat.listCommands': 'agent',
  'chat.listFiles': 'agent',
  'chat.listSkills': 'agent',
  'chat.onEvent': 'agent',
  'chat.onExit': 'agent',
  'chat.onReplayRequired': 'agent',
  'chat.onQueueChanged': 'agent',
  'chat.onQueueDrained': 'agent',
  'chat.openTimeline': 'agent',
  'chat.queue.clear': 'agent',
  'chat.queue.hold': 'agent',
  'chat.queue.list': 'agent',
  'chat.queue.move': 'agent',
  'chat.queue.push': 'agent',
  'chat.queue.release': 'agent',
  'chat.queue.remove': 'agent',
  'chat.queue.steer': 'agent',
  'chat.queue.update': 'agent',
  'chat.remove': 'never',
  'chat.reset': 'never',
  'chat.respondPermission': 'agent',
  'chat.restart': 'never',
  'chat.rewind': 'never',
  'chat.rewindPreview': 'never',
  'chat.searchTimeline': 'agent',
  'chat.send': 'agent',
  'chat.sendToolResult': 'agent',
  'chat.setCollaboration': 'agent',
  'chat.setEffort': 'agent',
  'chat.setFastMode': 'agent',
  'chat.setMode': 'agent',
  'chat.setModel': 'agent',
  // A restored chat's settings arrived from the hub's hand-off: re-read them (review 2, S4).
  'chat.settings.onChanged': 'agent',
  // `/btw`: a question to the running agent, like `send` — its answer never enters the chat.
  'chat.sideQuestion.ask': 'agent',
  'chat.sideQuestion.cancel': 'agent',
  'chat.start': 'agent',
  'chat.stopCommandTask': 'agent',
  'chat.stopSubAgent': 'agent',
  'chat.backups.list': 'never',
  'chat.backups.create': 'never',
  'chat.backups.delete': 'never',
  'chat.backups.restore': 'never',
  'chat.backups.settings': 'never',
  'chat.backups.configure': 'never',
  'chat.storage.status': 'never',
  'chat.storage.compact': 'never',
  'chat.storage.cancel': 'never',
  'chat.archives.list': 'never',
  'chat.archives.conversations': 'never',
  'chat.archives.read': 'never',
  'chat.archives.records': 'never',
  'chat.archives.attachment': 'never',
  'chat.archives.blob': 'never',
  'chat.archives.file': 'never',
  'chat.availability': 'agent',
  'chat.supports': 'agent',
  'chat.switchConversation': 'never',
  'chat.takeOver': 'never',
  'chat.tabState.get': 'never',
  'chat.tabState.saveDraft': 'never',
  'chat.tabState.saveScroll': 'never',
  'chat.testSetWatchdogTimings': 'never',
  'chat.testSeedEvents': 'never',
  'chat.testStorageSlack': 'never',
  'chat.testReadEvents': 'never',
  'chat.testProviderConfig': 'never',
  'chat.testProjection': 'never',
  'chat.testSeedPrompts': 'never',
  // Pins are the user's bookmarks: an agent may read them, never change them.
  'chat.pinnedMessages.list': 'agent',
  'chat.pinnedMessages.onChanged': 'agent',
  'chat.pinnedMessages.pin': 'never',
  'chat.pinnedMessages.unpin': 'never',
  // Side threads: `create` forks a new conversation, like `fork`.
  'chat.threads.create': 'never',
  'chat.threads.list': 'agent',
  'chat.threads.setClosed': 'never',
  'chat.threads.onChanged': 'agent',
  'chat.timelinePages': 'agent',
  'chat.toolDetail': 'agent',
  'chat.workspaceChanges.get': 'agent',
  'chat.workspaceChanges.getFileDiff': 'agent',
  'computers.claim': 'never',
  'computers.delete': 'never',
  // Needs attention (P3): reading what a pass could not process is like listing the
  // computers; Retry / Discard act on a computer's state, as rename/delete do.
  'computers.discardFault': 'never',
  // Reaching a session/tab directly is the same access as attaching to it.
  'computers.directRtcConnect': 'agent',
  'computers.extendDirectLinks': 'agent',
  'computers.faultedTasks': 'read',
  'computers.issueDirectLink': 'agent',
  'computers.list': 'read',
  'computers.listFaults': 'read',
  'computers.mintJoinToken': 'never',
  'computers.onStatusChange': 'read',
  'computers.rename': 'never',
  'computers.renameMachine': 'never',
  'computers.replace': 'never',
  'computers.resolveTaskComputer': 'read',
  'computers.retryFault': 'never',
  'computers.revokeComputer': 'never',
  'computers.setDisabled': 'never',
  'computers.setProjectDefaultComputer': 'never',
  'computers.setTaskComputer': 'never',
  'computers.setVisibility': 'never',
  // Offers to replace a re-enrolled computer: as listing the computers.
  'computers.takeovers': 'read',
  'computers.unrevoke': 'never',
  'diagnostics.exportBundle': 'never',
  'diagnostics.getConfig': 'never',
  'diagnostics.recordClientError': 'never',
  'diagnostics.recordClientEvent': 'never',
  'diagnostics.setConfig': 'never',
  'feedback.addMessage': 'never',
  'feedback.createThread': 'never',
  'feedback.deleteThread': 'never',
  'feedback.getMessages': 'never',
  'feedback.listThreads': 'never',
  'feedback.updateThreadDiscordId': 'never',
  'fileEditor.copy': 'files',
  'fileEditor.copyIn': 'never',
  'fileEditor.createDir': 'files',
  'fileEditor.createFile': 'files',
  'fileEditor.delete': 'files',
  'fileEditor.gitStatus': 'files',
  'fileEditor.listAllFiles': 'files',
  'fileEditor.readDir': 'files',
  'fileEditor.readFile': 'files',
  'fileEditor.rename': 'files',
  'fileEditor.searchFiles': 'files',
  'fileEditor.showInFinder': 'never',
  'fileEditor.watch': 'files',
  'fileEditor.writeFile': 'files',
  'history.getAutomationActionRuns': 'read',
  'history.listForTask': 'read',
  // Slay Mode's history (per user, keyed by the caller's id): reading it is `read`;
  // recording the caller's own actions into it is a write, so `tasks`.
  'history.slayMode.addEvents': 'tasks',
  'history.slayMode.listSessions': 'read',
  'history.slayMode.prune': 'tasks',
  'history.slayMode.setUndo': 'tasks',
  'history.slayMode.startSession': 'tasks',
  'history.slayMode.updateSession': 'tasks',
  'reports.listForTask': 'read',
  'reports.add': 'tasks',
  'reports.asks': 'read',
  'reports.recent': 'read',
  'reports.recentSince': 'read',
  'reports.digest': 'read',
  'reports.handoff': 'tasks',
  'findings.listForTask': 'read',
  'findings.record': 'tasks',
  'findings.dismiss': 'tasks',
  'findings.resolve': 'tasks',
  'findings.delegate': 'tasks',
  'findings.changedFiles': 'read',
  'findings.switchBack': 'tasks',
  'findings.moveToWorktree': 'tasks',
  'agentMessage.send': 'tasks',
  'agentMessage.target': 'tasks',
  'controls.list': 'read',
  'controls.set': 'tasks',
  'timeline.lanes': 'read',
  // The review inbox. `list` runs gh as the caller's computer's GitHub account (like
  // every `worktrees.*` gh call): full only. The repo map and task links are reads.
  // Slay Mode's rest (per user, keyed by the caller's id). Reading the caller's rest
  // state, log and calendar is `read`; writing their log or fetching their calendar is
  // `tasks`. Connecting a calendar stores a Google refresh token on the hub and
  // picking which calendars it reads is account access: full sign-ins only (like
  // `integrations.connect*`, `hub.connections.*`).
  'rest.calendar.app': 'read',
  'rest.calendar.calendars': 'read',
  // The hub's Google app (its client secret): hub config, full sign-ins only.
  'rest.calendar.clearApp': 'never',
  'rest.calendar.config': 'read',
  'rest.calendar.connect': 'never',
  'rest.calendar.disconnect': 'never',
  'rest.calendar.events': 'read',
  'rest.calendar.select': 'never',
  'rest.calendar.setApp': 'never',
  'rest.calendar.status': 'read',
  'rest.calendar.sync': 'tasks',
  'rest.log.close': 'tasks',
  'rest.log.list': 'read',
  'rest.log.open': 'tasks',
  'rest.log.touch': 'tasks',
  'rest.onState': 'read',
  'rest.state': 'read',
  'reviews.list': 'never',
  // Which of the caller's computers reads GitHub for the review inbox (account access).
  'reviews.ghComputers': 'never',
  'reviews.setGhComputer': 'never',
  'reviews.projectRepos': 'read',
  'reviews.taskLinks': 'read',
  'hub.describe': 'read',
  'hub.setLabel': 'never',
  'hub.users.list': 'never',
  'hub.users.access': 'read',
  // The caller's own AI-app connections: account access, so full sign-ins only.
  'hub.connections.list': 'never',
  'hub.connections.revoke': 'never',
  'hub.users.create': 'never',
  'hub.users.disable': 'never',
  'hub.users.enable': 'never',
  'hub.users.setRole': 'never',
  'hub.users.previewErasure': 'never',
  'hub.users.eraseContent': 'never',
  'hub.users.erasureReports': 'never',
  'hub.users.retryErasure': 'never',
  'hub.users.erasureReceipt': 'never',
  'hub.erasure.reports': 'never',
  'hub.erasure.retry': 'never',
  'hub.erasure.receipt': 'never',
  'integrations.applyStatusSync': 'never',
  'integrations.clearProjectConnection': 'never',
  'integrations.clearProjectProvider': 'never',
  'integrations.connectGithub': 'never',
  'integrations.connectJira': 'never',
  'integrations.connectLinear': 'never',
  'integrations.disconnect': 'never',
  'integrations.fetchProviderStatuses': 'never',
  'integrations.getBatchTaskSyncStatus': 'never',
  'integrations.getConnectionUsage': 'never',
  'integrations.getJiraTransitions': 'never',
  'integrations.getLink': 'never',
  'integrations.getProjectConnection': 'never',
  'integrations.getProjectMapping': 'never',
  'integrations.getTaskSyncStatus': 'never',
  'integrations.importGithubIssues': 'never',
  'integrations.importGithubRepositoryIssues': 'never',
  'integrations.importLinearIssues': 'never',
  'integrations.importProviderIssues': 'never',
  'integrations.listConnections': 'never',
  'integrations.listGithubIssues': 'never',
  'integrations.listGithubProjects': 'never',
  'integrations.listGithubRepositories': 'never',
  'integrations.listGithubRepositoryIssues': 'never',
  'integrations.listLinearIssues': 'never',
  'integrations.listLinearProjects': 'never',
  'integrations.listLinearTeams': 'never',
  'integrations.listProviderGroups': 'never',
  'integrations.listProviderIssues': 'never',
  'integrations.listProviderScopes': 'never',
  'integrations.pullTask': 'never',
  'integrations.pushTask': 'never',
  'integrations.pushUnlinkedTasks': 'never',
  'integrations.resyncProviderStatuses': 'never',
  'integrations.setProjectConnection': 'never',
  'integrations.setProjectMapping': 'never',
  'integrations.syncNow': 'never',
  'integrations.testClearGithubMocks': 'never',
  'integrations.testSeedGithubConnection': 'never',
  'integrations.testSetGithubRepositories': 'never',
  'integrations.testSetGithubRepositoryIssues': 'never',
  'integrations.unlinkTask': 'never',
  'integrations.updateConnection': 'never',
  'menu.onBrowserAgentTouched': 'never',
  'menu.onBrowserCreateTab': 'never',
  'menu.onBrowserEnsurePanelOpen': 'never',
  'menu.onCloseActiveTask': 'never',
  'menu.onCloseCurrentFocus': 'never',
  'menu.onCloseTask': 'never',
  'menu.onGoHome': 'never',
  'menu.onNewTemporaryTask': 'never',
  'menu.onOpenArtifact': 'never',
  'menu.onOpenProjectSettings': 'never',
  'menu.onOpenSettings': 'never',
  'menu.onOpenTask': 'never',
  'menu.onReloadApp': 'never',
  'menu.onReloadBrowser': 'never',
  'menu.onScreenshotTrigger': 'never',
  'menu.onSyncSessionId': 'never',
  'menu.onToggleAgentStatusPanel': 'never',
  'menu.onToggleGlobalAgentPanel': 'never',
  'menu.onUpdateStatus': 'never',
  'menu.onZoomFactorChanged': 'never',
  'menu.testEmit': 'never',
  'notify.onEmbeddedServerFailed': 'never',
  'notify.onSettingsChanged': 'never',
  'notify.onTasksChanged': 'read',
  // The caller's own open task tabs (a tab bar shared by their clients): reading
  // them is observing; opening, closing and reordering edit only their own view.
  'openTabs.close': 'tasks',
  'openTabs.list': 'read',
  'openTabs.onChanged': 'read',
  'openTabs.open': 'tasks',
  'openTabs.reorder': 'tasks',
  'processes.create': 'never',
  'processes.listAll': 'never',
  'processes.listForTask': 'never',
  'processes.onLog': 'never',
  'processes.onStats': 'never',
  'processes.onStatus': 'never',
  'processes.onTitle': 'never',
  'processes.remove': 'never',
  'processes.removeForTask': 'never',
  'processes.restart': 'never',
  'processes.spawn': 'never',
  'processes.stop': 'never',
  'processes.update': 'never',
  'projectGroups.create': 'tasks',
  'projectGroups.createFolderWithProjects': 'tasks',
  'projectGroups.delete': 'tasks',
  'projectGroups.list': 'tasks',
  'projectGroups.moveProject': 'tasks',
  'projectGroups.reorderProjectsInGroup': 'tasks',
  'projectGroups.reorderTopLevel': 'tasks',
  'projectGroups.update': 'tasks',
  'projects.create': 'tasks',
  'projects.delete': 'tasks',
  'projects.list': 'tasks',
  'projects.reorder': 'tasks',
  'projects.update': 'tasks',
  'projects.relocate': 'never',
  'projects.cloneFolder': 'never',
  'projects.uploadIcon': 'tasks',
  // The caller's own phones for push notifications. Registering one makes the hub
  // send it the titles of tasks whose agents are the caller's — what a read session
  // already sees — so every call is `read`.
  'push.register': 'read',
  'push.setPrefs': 'read',
  'push.status': 'read',
  'push.unregister': 'read',
  // The hub's Slack app config (admin, Hub settings): never from a scoped session.
  'slack.channelLinks': 'never',
  'slack.clearTokens': 'never',
  'slack.setMainProject': 'never',
  'slack.setTokens': 'never',
  'slack.status': 'never',
  'slack.unlinkChannel': 'never',
  'pty.ackEnsureAlive': 'agent',
  'pty.agentsCreate': 'never',
  'pty.agentsDelete': 'never',
  'pty.agentsGet': 'never',
  'pty.agentsList': 'never',
  'pty.agentsResetToDefaultState': 'never',
  'pty.agentsRestoreDefaults': 'never',
  'pty.agentsSyncCcs': 'never',
  'pty.agentsTest': 'never',
  'pty.agentsUpdate': 'never',
  'pty.attach': 'agent',
  'pty.chatList': 'agent',
  'pty.clearBuffer': 'agent',
  'pty.create': 'never',
  'pty.exists': 'agent',
  'pty.getBuffer': 'agent',
  'pty.getBufferSince': 'agent',
  'pty.getState': 'agent',
  'pty.interrupt': 'agent',
  'pty.kill': 'never',
  'pty.killTask': 'never',
  // Pause a task's main agent: ends its host process (resumable), as pty.kill does.
  'pty.pauseTask': 'never',
  'pty.list': 'agent',
  'pty.unattachedList': 'agent',
  'pty.unattachedAttach': 'never',
  'pty.unattachedKill': 'never',
  'pty.onUnattachedChange': 'agent',
  'pty.onAgentStarts': 'agent',
  'pty.onBackgroundJobs': 'agent',
  'pty.onWaitingOn': 'agent',
  'pty.onResize': 'agent',
  'pty.onData': 'agent',
  'pty.onDevServerDetected': 'agent',
  'pty.onEnsureAlive': 'agent',
  'pty.onExit': 'agent',
  'pty.onHibernateCancelled': 'agent',
  'pty.onHibernateWarn': 'agent',
  'pty.onHibernated': 'agent',
  'pty.onMoveReady': 'agent',
  'pty.onPrompt': 'agent',
  'pty.onResizeNeeded': 'agent',
  'pty.onRespawnSuggested': 'agent',
  'pty.onSessionDetected': 'agent',
  'pty.onStateChange': 'agent',
  'pty.onOutputAvailability': 'agent',
  'pty.onStats': 'agent',
  'pty.onTitleChange': 'agent',
  'pty.prioritize': 'agent',
  // Only answers/records where the pane wants the session; the restart is pty.kill's.
  'pty.requestMove': 'agent',
  'pty.resize': 'agent',
  'pty.sessionGetState': 'agent',
  'pty.sessionList': 'agent',
  'pty.setShellOverride': 'never',
  'pty.setTheme': 'never',
  'pty.submit': 'agent',
  'pty.testEmitExit': 'never',
  'pty.testEmitSessionDetected': 'never',
  'pty.testExecutionContext': 'never',
  'pty.testSetPtyCreateCapture': 'never',
  'pty.testTakePtyCreateOpts': 'never',
  'pty.testTakePtyKillCalls': 'never',
  'pty.testWarmStatus': 'never',
  'pty.touch': 'agent',
  'pty.validate': 'never',
  'pty.warmSetProjectTabCounts': 'never',
  'pty.write': 'agent',
  'settings.get': 'read',
  'settings.getMany': 'read',
  'settings.getAll': 'read',
  'settings.effective': 'read',
  'settings.projectOverrides': 'read',
  'settings.overridesOfKey': 'read',
  'settings.getEffectiveTheme': 'read',
  'settings.getThemeSource': 'read',
  'settings.onThemeChanged': 'read',
  'settings.set': 'tasks',
  'settings.setProjectOverride': 'tasks',
  'settings.clearProjectOverride': 'tasks',
  'settings.setTheme': 'read',
  // ── sharing (T-100): who else may reach a project, task or artifact. Reading it is
  // the board's reads; changing who gets in is a task write (the owner gate needs manage). ──
  'sharing.status': 'read',
  'sharing.directory': 'read',
  'sharing.myRoles': 'read',
  'sharing.projectMembers': 'read',
  'sharing.setProjectMember': 'tasks',
  'sharing.removeProjectMember': 'tasks',
  'sharing.taskSharing': 'read',
  'sharing.setTaskVisibility': 'tasks',
  'sharing.setTaskGrant': 'tasks',
  'sharing.removeTaskGrant': 'tasks',
  'sharing.artifactGrants': 'read',
  'sharing.setArtifactGrant': 'tasks',
  'sharing.removeArtifactGrant': 'tasks',
  'sharing.artifactsSharedWithMe': 'read',
  'sharing.markArtifactOpened': 'tasks',
  'sharing.onChanged': 'read',
  'tags.create': 'tasks',
  'tags.delete': 'tasks',
  'tags.getAllTaskTagIds': 'tasks',
  'tags.getForTask': 'tasks',
  'tags.list': 'tasks',
  'tags.reorder': 'tasks',
  'tags.setForTask': 'tasks',
  'tags.update': 'tasks',
  'task.addBlocker': 'tasks',
  'task.archive': 'tasks',
  'task.archiveMany': 'tasks',
  'task.complete': 'tasks',
  'task.completionLinks': 'tasks',
  'task.applyLinkedPrs': 'tasks',
  'task.removeCompletedWorktree': 'tasks',
  'task.acknowledge': 'tasks',
  'task.backToTodo': 'tasks',
  'task.setBlocked': 'tasks',
  'task.snooze': 'tasks',
  'task.create': 'tasks',
  'task.delete': 'tasks',
  'task.deleteConversation': 'tasks',
  'task.deleteMany': 'tasks',
  'task.get': 'tasks',
  'task.openDetails': 'tasks',
  // Each section is read through its own procedure, so its own scope decides it
  // (task-page.ts): without `agent`, the page comes without the agent's terminal.
  'task.openPage': 'tasks',
  'task.paths': 'tasks',
  'task.getAll': 'tasks',
  'task.getAllBlockedTaskIds': 'tasks',
  'task.getBlockers': 'tasks',
  'task.getBlockerWaits': 'tasks',
  'task.getBlocking': 'tasks',
  'task.getByProject': 'tasks',
  'task.getSiblingBrowserUrl': 'tasks',
  'task.getDeleted': 'tasks',
  'task.getSubTasks': 'tasks',
  'task.loadBoardData': 'tasks',
  'task.loadBoardRows': 'tasks',
  'task.loadBoardChanges': 'tasks',
  'task.search': 'tasks',
  'task.mentions': 'tasks',
  'task.loadArchivedRows': 'tasks',
  'task.onChanged': 'tasks',
  'task.onLayoutChanged': 'tasks',
  'task.onPathsChanged': 'tasks',
  'task.removeBlocker': 'tasks',
  'task.reorder': 'tasks',
  'task.reorderPinned': 'tasks',
  'task.resetConversation': 'tasks',
  'task.restore': 'tasks',
  'task.setBlockerState': 'tasks',
  'task.setBlockerWaits': 'tasks',
  'task.setBlockers': 'tasks',
  'task.setBrowserTabLocked': 'tasks',
  'task.startMainAgent': 'never',
  // Changes which agent task-wide commands address.
  'task.promoteMainAgent': 'never',
  'task.switchConversation': 'tasks',
  // Stops the live main agent (as pty.kill / chat.kill do).
  'task.switchMode': 'never',
  'task.testRecordPendingSpawn': 'never',
  'task.unarchive': 'tasks',
  'task.update': 'tasks',
  'task.triage': 'tasks',
  'task.updateMany': 'tasks',
  'task.moveToProject': 'tasks',
  'task.duplicate': 'tasks',
  'task.movePreview': 'tasks',
  'task.computerMovePreview': 'tasks',
  'task.computerMove': 'tasks',
  'task.beginComputerMove': 'tasks',
  'task.runComputerMove': 'tasks',
  'task.cancelComputerMove': 'tasks',
  'task.cloneForComputerMove': 'tasks',
  'taskMoves.abort': 'tasks',
  'taskMoves.addRemoteBlockers': 'tasks',
  'taskMoves.onChanged': 'tasks',
  'taskMoves.advance': 'tasks',
  'taskMoves.commit': 'tasks',
  'taskMoves.export': 'tasks',
  'taskMoves.import': 'tasks',
  'taskMoves.copy': 'tasks',
  'taskMoves.copyProject': 'tasks',
  'taskMoves.begin': 'tasks',
  'taskMoves.beginProject': 'tasks',
  'taskMoves.cancel': 'tasks',
  'taskMoves.fail': 'tasks',
  'taskMoves.finishLocal': 'tasks',
  'taskMoves.resolveTarget': 'tasks',
  'taskMoves.clearAction': 'tasks',
  'taskMoves.get': 'tasks',
  'taskMoves.list': 'tasks',
  'taskMoves.pause': 'tasks',
  'taskMoves.preview': 'tasks',
  'taskMoves.projectPreview': 'tasks',
  'taskMoves.projectRedirects': 'tasks',
  'taskMoves.progress': 'tasks',
  'taskMoves.redirects': 'tasks',
  'taskMoves.release': 'tasks',
  'taskMoves.sessionsExport': 'tasks',
  'taskMoves.skipSessions': 'tasks',
  'taskMoves.sessionsRead': 'tasks',
  'taskMoves.sessionsReadAttachment': 'tasks',
  'taskMoves.sessionsDiscard': 'tasks',
  'taskMoves.sessionsBegin': 'tasks',
  'taskMoves.sessionsChunk': 'tasks',
  'taskMoves.sessionsFinish': 'tasks',
  'taskMoves.sessionsPutAttachment': 'tasks',
  'taskMoves.sessionsActivate': 'tasks',
  'taskMoves.sessionsImportLedger': 'tasks',
  'taskMoves.sessionsRegister': 'tasks',
  'taskMoves.sessionsFiles': 'tasks',
  'taskMoves.sessionsFileRead': 'tasks',
  'taskMoves.sessionsFilesMissing': 'tasks',
  'taskMoves.sessionsFileWrite': 'tasks',
  'taskMoves.remoteBlockers': 'tasks',
  'taskMoves.removeRemoteBlocker': 'tasks',
  'taskMoves.resume': 'tasks',
  'taskTerminals.create': 'tasks',
  'taskTerminals.delete': 'tasks',
  'taskTerminals.ensureMain': 'tasks',
  'taskTerminals.list': 'tasks',
  'taskTerminals.listAutoRestoreTasks': 'tasks',
  'taskTerminals.listHibernatedSessions': 'tasks',
  'taskTerminals.moveToGroup': 'tasks',
  'taskTerminals.onChanged': 'tasks',
  'taskTerminals.split': 'tasks',
  'taskTerminals.update': 'tasks',
  'telemetry.onIpcEvent': 'never',
  'template.create': 'never',
  'template.delete': 'never',
  'template.get': 'never',
  'template.getByProject': 'never',
  'template.setDefault': 'never',
  'template.update': 'never',
  'testPanel.applyProfile': 'never',
  'testPanel.createCategory': 'never',
  'testPanel.createLabel': 'never',
  'testPanel.deleteCategory': 'never',
  'testPanel.deleteLabel': 'never',
  'testPanel.deleteProfile': 'never',
  'testPanel.getCategories': 'never',
  'testPanel.getFileLabels': 'never',
  'testPanel.getFileNotes': 'never',
  'testPanel.getLabels': 'never',
  'testPanel.getProfiles': 'never',
  'testPanel.reorderCategories': 'never',
  'testPanel.saveProfile': 'never',
  'testPanel.scanFiles': 'never',
  'testPanel.setFileNote': 'never',
  'testPanel.toggleFileLabel': 'never',
  'testPanel.updateCategory': 'never',
  'testPanel.updateLabel': 'never',
  'usageAnalytics.query': 'read',
  'usageAnalytics.refresh': 'read',
  'usageAnalytics.taskCost': 'read',
  'workspace.forgetProjectPath': 'never',
  'workspace.listDir': 'never',
  'workspace.listRoots': 'never',
  'workspace.mkdir': 'never',
  'workspace.pathExists': 'never',
  'workspace.resolveProjectPath': 'never',
  'workspace.setAllowedRoots': 'never',
  'workspace.setProjectPath': 'never',
  'worktrees.abortMerge': 'never',
  'worktrees.abortRebase': 'never',
  'worktrees.addPrComment': 'never',
  'worktrees.addPrDraftComment': 'never',
  'worktrees.addPrLineComment': 'never',
  'worktrees.analyzeConflict': 'never',
  'worktrees.applyStash': 'never',
  'worktrees.branchFromStash': 'never',
  'worktrees.checkGhInstalled': 'never',
  'worktrees.checkoutBranch': 'never',
  'worktrees.commitFiles': 'never',
  'worktrees.continueRebase': 'never',
  'worktrees.copyIgnoredFiles': 'never',
  'worktrees.createBranch': 'never',
  'worktrees.createPr': 'never',
  'worktrees.createStash': 'never',
  'worktrees.createWorktree': 'never',
  'worktrees.deleteBranch': 'never',
  'worktrees.deletePrReviewComment': 'never',
  'worktrees.detectChildRepos': 'never',
  'worktrees.detectWorktrees': 'never',
  'worktrees.discardFile': 'never',
  'worktrees.discardPrPendingReview': 'never',
  'worktrees.dropStash': 'never',
  'worktrees.editPrComment': 'never',
  'worktrees.fetch': 'never',
  'worktrees.getAheadBehind': 'never',
  'worktrees.getAheadBehindUpstream': 'never',
  'worktrees.getCommitDag': 'never',
  'worktrees.getCommitsBeforeRef': 'never',
  'worktrees.getCommitsSince': 'never',
  'worktrees.getConflictContent': 'never',
  'worktrees.getConflictedFiles': 'never',
  'worktrees.getCurrentBranch': 'never',
  'worktrees.getDefaultBranch': 'never',
  'worktrees.getDiffStats': 'never',
  'worktrees.getFileDiff': 'never',
  'worktrees.getGhUser': 'never',
  'worktrees.getIgnoredFileTree': 'never',
  'worktrees.openIgnoredTree': 'never',
  'worktrees.listIgnoredTree': 'never',
  'worktrees.matchIgnoredTree': 'never',
  'worktrees.getMergeBase': 'never',
  'worktrees.getMergeContext': 'never',
  'worktrees.getPrByUrl': 'never',
  'worktrees.getPrForCheckout': 'never',
  'worktrees.getPrComments': 'never',
  'worktrees.getPrDetail': 'never',
  'worktrees.getPrBehindBy': 'never',
  'worktrees.getPrDiff': 'never',
  'worktrees.getPrRangeDiff': 'never',
  'worktrees.getRebaseProgress': 'never',
  'worktrees.getRecentCommits': 'never',
  'worktrees.getRemoteUrl': 'never',
  'worktrees.getResolvedCommitDag': 'never',
  'worktrees.getResolvedForkGraph': 'never',
  'worktrees.getResolvedRecentCommits': 'never',
  'worktrees.getResolvedUpstreamGraph': 'never',
  'worktrees.getBranchGraph': 'never',
  'worktrees.getGitSummary': 'never',
  'worktrees.getStashDiff': 'never',
  'worktrees.getStatusSummary': 'never',
  'worktrees.getUntrackedFileDiff': 'never',
  'worktrees.getUntrackedFileDiffs': 'never',
  'worktrees.getFileDiffsPage': 'never',
  'worktrees.readGitText': 'never',
  'worktrees.getWorkingDiff': 'never',
  'worktrees.getWorktreeMetadata': 'never',
  'worktrees.hasGithubRemote': 'never',
  'worktrees.hasUncommittedChanges': 'never',
  'worktrees.init': 'never',
  'worktrees.isDirty': 'never',
  'worktrees.isGitRepo': 'never',
  'worktrees.isMergeInProgress': 'never',
  'worktrees.isRebaseInProgress': 'never',
  'worktrees.listBranches': 'never',
  'worktrees.listBranchesDetailed': 'never',
  'worktrees.listOpenPrs': 'never',
  'worktrees.listProjectRepos': 'never',
  'worktrees.listRemoteBranches': 'never',
  'worktrees.listStashes': 'never',
  'worktrees.mergeFrom': 'never',
  'worktrees.mergeIntoParent': 'never',
  'worktrees.mergePr': 'never',
  'worktrees.mergeWithAI': 'never',
  'worktrees.onCreateWorktreePhase': 'never',
  'worktrees.onDiffChanged': 'never',
  'worktrees.onDiffWatchFailed': 'never',
  'worktrees.popStash': 'never',
  'worktrees.pruneRemote': 'never',
  'worktrees.pull': 'never',
  'worktrees.push': 'never',
  'worktrees.rebaseOnto': 'never',
  'worktrees.removeWorktree': 'never',
  'worktrees.replyToPrThread': 'never',
  'worktrees.requestPrReviewers': 'never',
  'worktrees.resolveChildBranches': 'never',
  'worktrees.resolveCopyBehavior': 'never',
  'worktrees.revealInFinder': 'never',
  'worktrees.setPrAutoMerge': 'never',
  'worktrees.markPrReady': 'never',
  'worktrees.getPrWatch': 'never',
  'worktrees.setPrWatch': 'never',
  'worktrees.setPrFileViewed': 'never',
  'worktrees.setPrThreadResolved': 'never',
  'worktrees.skipRebaseCommit': 'never',
  'worktrees.stageAll': 'never',
  'worktrees.stageFile': 'never',
  'worktrees.submitPrReview': 'never',
  'worktrees.unstageAll': 'never',
  'worktrees.unstageFile': 'never',
  'worktrees.updatePrBranch': 'never',
  'worktrees.watchStart': 'never',
  'worktrees.watchStop': 'never',
  'worktrees.writeResolvedFile': 'never'
}

/**
 * Resolve the minimum scope a path requires. `undefined` (path not in the
 * policy) is treated as `never` by the caller (`trpc.ts`) — this function
 * itself does not special-case that, so the caller's fail-closed behavior is
 * visible at the call site rather than hidden in here.
 */
export function requiredScope(path: string): ProcedureScope | undefined {
  return SCOPE_POLICY[path]
}

/**
 * Whether a principal holding `scopes` may call `path`. `full` always passes
 * (skips the policy entirely — every existing client stays byte-identical).
 * An unclassified path (not in `SCOPE_POLICY`) is refused — `scopes.test.ts`
 * asserts no live path is ever in that state.
 */
export function isPathAllowed(scopes: readonly Scope[], path: string): boolean {
  if (scopes.includes('full')) return true
  const required = requiredScope(path)
  if (required === undefined || required === 'never') return false
  return scopes.includes(required)
}

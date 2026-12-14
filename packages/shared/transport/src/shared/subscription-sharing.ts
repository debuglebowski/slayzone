/**
 * Which tRPC subscriptions one hub socket may serve to several consumers through ONE
 * upstream subscription (`client/shareSubscriptionsLink.ts`).
 *
 * WHY: every mounted consumer (each open task tab's page, each store) subscribes on its
 * own, and tRPC's wsLink sends each one to the hub. N open tabs of a hub = N server-side
 * listeners per event, every event sent N times and filtered on the client. The hub
 * warned `MaxListenersExceededWarning` (11 listeners) on slay.normain.com, 2026-12-14.
 *
 * Sharing is per socket (per hub client), never across: the server keeps state per
 * socket (principal, window id, owner-gate filters), the same for every consumer on it.
 *
 * Modes:
 * - `events` — emits only when something happens later. Shared; a consumer that
 *   joins an open upstream receives what fires from then on, like a fresh one would.
 * - `latest` — sends its FULL state on subscribe and again on every change. Shared,
 *   and a consumer that joins late is given the last value at once (the owner gate
 *   drops a repeated cut per stream, so it would otherwise never see one).
 * - `own` — never shared: each subscriber is a separate party on the server.
 *
 * A path missing here is not shared (`own`): safe for a hub newer than this app.
 * `apps/api/src/subscription-sharing.test.ts` checks this map against the live
 * `appRouter`, so a new subscription fails CI until it is classified here.
 *
 * Pure data, no router import (same rule as `scopes.ts`).
 *
 * @module transport/shared/subscription-sharing
 */

export type SubscriptionSharing = 'events' | 'latest' | 'own'

export const SUBSCRIPTION_SHARING: Readonly<Record<string, SubscriptionSharing>> = {
  'agentLifecycle.onEvent': 'events',
  'agentPrompts.onChanged': 'events',
  'agentSessions.onChanged': 'events',
  'agentTurns.onChanged': 'events',

  'app.auth.onCallback': 'events',
  // Presence: attaches the socket's principal once; one live consumer is presence.
  'app.browserRelay.present': 'events',
  // Each subscriber registers a host of its own (fresh hostId, `hello` first).
  'app.browserRelay.serve': 'own',
  'app.floatingAgent.onCollapseChanged': 'events',
  'app.floatingAgent.onSessionChanged': 'events',
  'app.floatingAgent.onState': 'events',
  'app.taskWindows.onListChanged': 'events',
  'app.taskWindows.onOwnershipChanged': 'events',
  'app.taskWindows.onPanelCloseRequest': 'events',
  'app.taskWindows.onPanelsReleasedOnClose': 'events',
  'app.taskWindows.onPrimaryActiveChanged': 'events',

  'artifacts.onContentChanged': 'events',
  'automations.onChanged': 'events',

  // Asks the tab's computers for full events while watched (one watch per upstream).
  'chat.onEvent': 'events',
  'chat.onExit': 'events',
  'chat.onQueueChanged': 'events',
  'chat.onQueueDrained': 'events',
  'chat.onReplayRequired': 'events',
  'chat.pinnedMessages.onChanged': 'events',
  'chat.settings.onChanged': 'events',
  'chat.threads.onChanged': 'events',

  'computers.onStatusChange': 'events',
  // One computer-side watcher per upstream; completes/errors when the computer is lost.
  'fileEditor.watch': 'events',

  'menu.onBrowserAgentTouched': 'events',
  'menu.onBrowserCreateTab': 'events',
  'menu.onBrowserEnsurePanelOpen': 'events',
  'menu.onCloseActiveTask': 'events',
  'menu.onCloseCurrentFocus': 'events',
  'menu.onCloseTask': 'events',
  'menu.onGoHome': 'events',
  'menu.onNewTemporaryTask': 'events',
  'menu.onOpenArtifact': 'events',
  'menu.onOpenProjectSettings': 'events',
  'menu.onOpenSettings': 'events',
  'menu.onOpenTask': 'events',
  'menu.onReloadApp': 'events',
  'menu.onReloadBrowser': 'events',
  'menu.onScreenshotTrigger': 'events',
  'menu.onSyncSessionId': 'events',
  'menu.onToggleAgentStatusPanel': 'events',
  'menu.onToggleGlobalAgentPanel': 'events',
  'menu.onUpdateStatus': 'events',
  'menu.onZoomFactorChanged': 'events',

  'notify.onEmbeddedServerFailed': 'events',
  'notify.onSettingsChanged': 'events',
  'notify.onTasksChanged': 'events',

  'openTabs.onChanged': 'events',

  'processes.onLog': 'events',
  'processes.onStats': 'events',
  'processes.onStatus': 'events',
  'processes.onTitle': 'events',

  // The starting agents: the whole list on subscribe, then the whole list per change.
  'pty.onAgentStarts': 'latest',
  'pty.onBackgroundJobs': 'events',
  // Registers output-relay interest, refcounted on the server.
  'pty.onData': 'events',
  'pty.onDevServerDetected': 'events',
  'pty.onEnsureAlive': 'events',
  'pty.onExit': 'events',
  'pty.onHibernateCancelled': 'events',
  'pty.onHibernateWarn': 'events',
  'pty.onHibernated': 'events',
  'pty.onMoveReady': 'events',
  'pty.onOutputAvailability': 'events',
  'pty.onPrompt': 'events',
  'pty.onResize': 'events',
  'pty.onResizeNeeded': 'events',
  'pty.onRespawnSuggested': 'events',
  'pty.onSessionDetected': 'events',
  'pty.onStateChange': 'events',
  'pty.onStats': 'events',
  'pty.onTitleChange': 'events',
  // The unattached sessions: the whole list on subscribe, then per change.
  'pty.onUnattachedChange': 'latest',
  'pty.onWaitingOn': 'events',

  // The caller's rest state: now, then on every change and tick (always the whole state).
  'rest.onState': 'latest',

  'settings.onThemeChanged': 'events',
  'sharing.onChanged': 'events',

  'task.onChanged': 'events',
  'task.onLayoutChanged': 'events',
  'task.onPathsChanged': 'events',
  'taskMoves.onChanged': 'events',
  'taskTerminals.onChanged': 'events',
  'telemetry.onIpcEvent': 'events',

  'worktrees.onCreateWorktreePhase': 'events',
  'worktrees.onDiffChanged': 'events',
  'worktrees.onDiffWatchFailed': 'events'
}

/** How `path` may be shared; `own` (not shared) for a path this app does not know. */
export function subscriptionSharing(path: string): SubscriptionSharing {
  return Object.hasOwn(SUBSCRIPTION_SHARING, path)
    ? (SUBSCRIPTION_SHARING[path] as SubscriptionSharing)
    : 'own'
}

import { createComputerUpgradeStatusHandler } from './computer-upgrade-status'
import { authorizeComputerCredential } from './computer-auth'
import { flushComputerHeartbeats, saveComputerUpgradeStatus } from '@slayzone/computers/server'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { type WebSocket, WebSocketServer } from 'ws'
import { wsCompression } from '@slayzone/computer-transport/shared'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import {
  appRouter,
  createMcpRestApp,
  parseAuthCallbackUrl,
  getAuthEvents,
  setHubDescribeDeps,
  setMcpConnectionsDeps,
  setAuthGate,
  restPrincipalOf
} from '@slayzone/api'
import {
  beginTerminalShutdown,
  clearWindowTabCounts,
  stopIdleChecker,
  teardownAllWarm
} from '@slayzone/terminal/hub'
import {
  createAppSignIn,
  createAuthExpressApp,
  createDevicePage,
  createMcpOAuthPages,
  createWebSignIn,
  ENTRA_AUTHORITY,
  listMcpConnections,
  loadEntraClientCredential,
  mcpOAuthConfigOf,
  mcpOAuthRouteOf,
  revokeMcpConnections,
  stripAuthorizeCredentials,
  ssoDisplayLabelOf
} from '@slayzone/hub-auth/server'
import {
  bindInHubPortBlock,
  ensureDataRoot,
  getServerHost,
  getSlayzoneHomeDir,
  getTrpcPort
} from '@slayzone/platform'
import { resolveHubName } from '@slayzone/platform/slayzone-config'
import { currentOsUser } from '@slayzone/platform/hub-discovery'
import {
  getDatabasePathFromEnv,
  getServerDiagnosticsDatabasePath,
  openServerDatabase,
  openServerDiagnosticsDatabase
} from './db.js'
import {
  assertAuthLoaded,
  assertComputersReady,
  assertHubBootRules,
  assertSsoCredential
} from './boot-rules.js'
import { getProjectFolderHost } from '@slayzone/projects/server'
import { guardAuthRequestBody } from './auth-body-limit'
import { composeServer } from './composition.js'
import { deriveComputerHubUrl } from './computer-listener.js'
import { startSidecarSocketServer, type SidecarSocketServer } from './sidecar-socket.js'
import { handleHealth, type HealthState } from './health.js'
import { handleWebAssets } from './web-assets.js'
import { getServerBuildInfo } from './build-info.js'
import { ensureBootstrapOwner } from './bootstrap-owner'
import { backfillOwnership } from './ownership-backfill.js'
import { settleLegacyChatTablesAtBoot } from './legacy-chat-tables-boot'
import { BREAK_GLASS_PATH, handleBreakGlassRequest } from './break-glass'
import {
  type HubAdminSocket,
  resolveHubAdminSocketPath,
  startHubAdminSocket
} from './hub-admin-socket.js'
import { createLogger } from './log.js'
import { claimServerPort } from './port-claim.js'
import { createHubTrpcContext } from './trpc-socket-context.js'
import { hasDotSegment, parseCookieHeader, withRestAuth } from './rest-auth.js'
import { handleDevSql, isDevSqlEnabled } from './dev-sql.js'
import { cookieOriginDecision, resolveAllowedWebOrigins } from './ws-origin.js'
import {
  httpRequestRefusal,
  trpcUpgradeRefusal,
  type BrowserGuardOptions
} from './browser-request-guard.js'
import { createWebSessionRoutes } from './web-session-routes.js'
import {
  mintBrowserWebSession,
  WEB_SESSION_COOKIE_NAME,
  webSessionCookieSecure
} from './web-sessions.js'
import {
  createBootStepRecorder,
  diagnosticsBlobDirBeside,
  getDiagnosticsConfig,
  getDiagnosticsDb,
  recordDiagnosticEvent,
  flushWriteQueue,
  startRetentionScheduler,
  stopRetentionScheduler
} from '@slayzone/diagnostics/server'
import { routeOf, securityEvent } from '@slayzone/platform/security-log'
import { LATEST_MIGRATION_VERSION } from '@slayzone/db-migrations'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  type ApplyRestoreResult,
  applyPendingRestore,
  confirmOpenedRestore,
  pendingRestore,
  rollbackRestore
} from './restore-swap'
import { readDataGeneration } from '@slayzone/platform/hub-data-generation'
import { HUB_SLOW_BOOT_LINE } from '@slayzone/platform/hub-boot-signal'
import { acquireHubRootLock } from './root-lock'
import { startEventLoopStallDetector } from '@slayzone/platform/event-loop-stall'
import {
  adoptClientAddress,
  clientAddress,
  NO_TRUSTED_PROXIES,
  readTrustedProxies,
  trustedProxiesBootWarning
} from '@slayzone/platform/client-address'
import type { ServerHandle, StartServerConfig } from './index.js'
import { withSecurityHeaders } from './security-headers.js'
import { createWarmWindowSockets } from './warm-window-sockets.js'
import { createTrpcSocketHeartbeat } from './trpc-socket-heartbeat.js'
import { createTrpcSocketStatus } from './trpc-socket-status.js'
import { createHubFloodGuard, refuseUpgrade } from './flood-limits.js'
import { createHubCliRelay, relayOwnerAccount } from './cli-relay'

/**
 * The web shell's build output (`@slayzone/web-shell`'s `vite.config.ts` sets
 * `build.outDir` to exactly this path). Computed as an OFFSET from this
 * file's own location — via `__dirname`, NOT `import.meta.url` (esbuild
 * cannot rewrite that for a CJS bundle; it warns and silently empties it,
 * see build.mjs's `format: 'cjs'`) — so it resolves correctly whether this
 * module runs as raw TS source (`packages/apps/hub/src/server.ts` — dev,
 * tests) or bundled (`packages/apps/hub/dist/bin.cjs` — production): both
 * are exactly one level below the hub package root, `join(<that dir>, '..',
 * 'dist', 'web')` lands on `<package root>/dist/web` either way.
 */
const WEB_ROOT = join(__dirname, '..', 'dist', 'web')

export async function startServer(cfg: StartServerConfig = {}): Promise<ServerHandle> {
  // Boot timings, summarized into the `sidecar.boot` event below.
  const bootSteps = createBootStepRecorder()
  const host = cfg.host ?? getServerHost()
  const supervised = process.env.SLAYZONE_SUPERVISED === '1'

  // Every rule that refuses to start the hub runs HERE, before it creates its data
  // directory, opens its database or binds a port — see boot-rules.ts for the
  // rules (B1–B15) and the reasoning behind each. A refusal throws a message that
  // names the variable to change.
  //
  // `SLAYZONE_SUPERVISED` keeps only the meaning "started by the desktop app" (hub
  // name, restore allowed, no prompts, no config file, listens on loopback). It no
  // longer decides anything about login: that is `SLAYZONE_HUB_REQUIRE_LOGIN`, which
  // the desktop app sets to 0 for its own hub.
  const boot = assertHubBootRules({
    env: process.env,
    host,
    supervised,
    devSqlEnabled: isDevSqlEnabled()
  })
  const { switches } = boot
  // B7, second half: Entra sign-in's certificate and key load — still before the hub
  // has created anything. Null unless SSO is on (login required + ENABLE_SSO=1).
  const sso = assertSsoCredential(boot, loadEntraClientCredential)

  const dataRoot = cfg.storeDir ?? ensureDataRoot()
  const log = createLogger(dataRoot)

  const dbPath = getDatabasePathFromEnv()
  // A restore staged before the last exit (backup.ts → restore-swap.ts) is swapped in
  // HERE, before anything opens the database. A backup that cannot run is refused and
  // the old database kept; an I/O failure mid-swap fails this boot and the next one
  // resumes from the recorded phase. Only when this process owns the database.
  // One hub per root, for this hub's whole life (root-lock.ts, review-2 L7): taken
  // before a staged restore can swap the database file.
  const rootLock = cfg.db ? null : acquireHubRootLock(dataRoot)
  // Before the long part: a supervisor waits for this boot instead of killing it at
  // its ordinary deadline (hub-boot-signal.ts). Every staged phase, rollback included.
  if (!cfg.db && pendingRestore(dataRoot)) process.stdout.write(`${HUB_SLOW_BOOT_LINE}\n`)
  let lastRestore: ApplyRestoreResult = cfg.db
    ? { status: 'none' }
    : applyPendingRestore({ dataRoot, dbPath, latestVersion: LATEST_MIGRATION_VERSION })
  // The hub owns the schema however it was started. `supervised` still gates the
  // sidecar socket and the loopback-bind rule above — but not this: a second
  // migrator in the Electron host is exactly the two-writers-one-file split being
  // removed.
  // Migrations are user_version-gated and individually atomic, so this is a no-op
  // against an already-current store.
  //
  // A restored file must prove it starts (opens + migrates) before the old one goes
  // (restore-swap.ts confirmRestore). If it does not, the old file is put back and
  // opened instead: a backup that cannot run never leaves a hub unable to boot.
  let db: SlayzoneDb
  if (cfg.db) {
    db = cfg.db
  } else if (lastRestore.status === 'applied-unverified') {
    const restored = lastRestore.backup
    let opened: SlayzoneDb | null = null
    try {
      opened = await openServerDatabase()
    } catch (err) {
      // A failed open closes its own connection (db-worker): the files are free.
      log(
        `[slayzone] restored backup ${restored} failed to open: ${err instanceof Error ? err.message : String(err)} — putting the previous data back`
      )
      lastRestore = rollbackRestore({
        dataRoot,
        dbPath,
        error: `The restored backup could not be opened (${err instanceof Error ? err.message : String(err)})`
      })
    }
    if (opened) {
      db = opened
      // Outside the open's try (L1): the restored file DID start, so a confirm that
      // fails is never answered with a rollback under this open connection. Once its
      // journal says `confirmed` the next start finishes it and this one serves; if
      // even that record failed, the next start would roll back whatever this one
      // wrote — so it does not serve at all (restore-swap.ts RestoreNotConfirmedError).
      try {
        lastRestore = await confirmOpenedRestore({ dataRoot, dbPath })
      } catch (err) {
        log(
          `[slayzone] restore of ${restored}: ${err instanceof Error ? err.message : String(err)}`
        )
        await opened.close().catch(() => {
          /* the process exits next; its connection goes with it */
        })
        throw err
      }
      if (lastRestore.status === 'applied' && pendingRestore(dataRoot)?.phase === 'confirmed') {
        log(
          `[slayzone] restore of ${restored} applied; finishing the confirm failed — the next start finishes it`
        )
      }
    } else {
      db = await openServerDatabase()
    }
  } else {
    db = await openServerDatabase()
  }
  if (lastRestore.status !== 'none') {
    log(
      `[slayzone] restore ${lastRestore.status}: ${lastRestore.backup}${
        lastRestore.status === 'refused' ? ` (${lastRestore.error})` : ''
      }`
    )
    securityEvent({
      event: 'hub.restore',
      outcome: lastRestore.status === 'applied' ? 'success' : 'failure',
      level: lastRestore.status === 'applied' ? 'info' : 'error',
      targetKind: 'hub',
      detail: {
        phase: lastRestore.status,
        backup: lastRestore.backup,
        ...(lastRestore.status === 'refused' ? { error: lastRestore.error } : {})
      }
    })
  }
  const ownsDb = cfg.db === undefined
  log(`db opened: ${dbPath} (schema bootstrapped)`)
  bootSteps.step('db opened')
  // Before any service exists: the legacy chat tables go once every chat migrated
  // (robustness plan §9, Phase 8). Never blocks boot.
  await settleLegacyChatTablesAtBoot(db, log)

  // Separate diagnostics events DB so THIS process's recordDiagnosticEvent calls
  // (pty + agent pool run here) persist + are queryable, instead of buffering +
  // dropping. Always owned here (independent of cfg.db).
  const diagnosticsDb = await openServerDiagnosticsDatabase()

  // A frozen main thread looks dead to everything talking to this hub: computer
  // heartbeats go unanswered, sockets drop, timers fire late all at once. Record
  // every freeze of a second or more WITH the evidence that names its cause — a
  // ~20s freeze on 2026-10-23 left nothing but a 20s gap in these diagnostics.
  const stallDetector = startEventLoopStallDetector({
    onStall: (stall) =>
      recordDiagnosticEvent({
        level: 'warn',
        source: 'server',
        event: 'server.event_loop_stall',
        message: `main thread froze for ${String(stall.durationMs)}ms`,
        payload: stall
      })
  })

  // Populate every transport registry BEFORE accepting connections, so the
  // first procedure call can't hit an uninitialized dep.
  const composition = composeServer({
    db,
    dataRoot,
    lastRestore,
    standalone: !supervised,
    requireLogin: switches.requireLogin,
    publicAddress: boot.publicAddress,
    sso,
    enablePassword: switches.enablePassword,
    enableMcpOAuth: switches.enableMcpOAuth,
    // Flood limits (T-26): better-auth's limiter and the /computers caps. On exactly
    // where other machines can reach this hub; never on the desktop app's (B1/B9 keep a
    // login-off, supervised hub on loopback with no public address).
    floodLimits: boot.reachable,
    diagnostics: {
      db: diagnosticsDb,
      blobDir: diagnosticsBlobDirBeside(getServerDiagnosticsDatabasePath())
    }
  })
  const mcpRest = createMcpRestApp(composition.restDeps)
  log('composition wired (tRPC registries + MCP/REST app)')
  bootSteps.step('composition wired')

  // Diagnostics retention: one pruner per diagnostics DB file. A supervised hub
  // writes its desktop host's file, and the host prunes it; any other hub
  // (standalone, remote, chromium fork) is the only process on its file, so it
  // prunes its own — rows past retentionDays and the payload blobs beside them.
  const ownsDiagnosticsRetention = !supervised
  if (ownsDiagnosticsRetention) {
    startRetentionScheduler({ getDb: getDiagnosticsDb, getConfig: getDiagnosticsConfig })
  }

  // --- Computer transport ---
  // `composition.computersReady` resolves the async computer init (createHubAuth runs
  // better-auth migrations, then the gateway builds). A hub always accepts
  // computers, so this always runs; the null-guards below are init-FAILURE
  // degradation (createHubAuth threw) — not a mode — so a broken auth DB can't
  // crash the whole hub, it just leaves computer enroll unavailable.
  await composition.computersReady
  bootSteps.step('computers ready')
  const computerGateway = composition.computerGateway
  const hubAuth = composition.hubAuth
  const handleUpgradeStatus = createComputerUpgradeStatusHandler({
    authorize: async (key) =>
      hubAuth ? ((await authorizeComputerCredential(db, hubAuth, key))?.computer.id ?? null) : null,
    save: (id, status) => saveComputerUpgradeStatus(db, id, status)
  })
  // better-auth express app for `/api/auth/*`. Mounted via a direct dispatch in
  // the HTTP request handler BELOW (not inside the mcpRest express app) so the
  // RAW request body reaches better-auth — mcpRest applies `express.json()`,
  // which would consume the body before better-auth sees it.
  const authApp = hubAuth ? createAuthExpressApp(hubAuth) : null
  // Device sign-in's approval page (T-14, hub-auth `device-page.ts`): `/device`, where a
  // person approves a CLI/desktop sign-in after signing in through Entra. Entra hubs
  // only; everywhere else `/device` falls through to the web shell / 404 as before.
  const devicePage =
    hubAuth && boot.ssoActive
      ? createDevicePage(hubAuth, { signInOrigin: new URL(ENTRA_AUTHORITY).origin })
      : null
  if (computerGateway) log('computer transport ready (gateway + hub-auth loaded)')

  // Multi-hub: wire the client-facing `hub.describe` deps so a connecting client
  // learns whether this hub enforces auth and which switches it runs with.
  //
  // Whether clients must sign in is the `SLAYZONE_HUB_REQUIRE_LOGIN` switch — the
  // ONE thing that decides it. It is not derived from how the hub was started
  // (`supervised`), from whether it is loopback, or from any mode. (Boot rule B1
  // is what keeps a login-less hub from being reachable off-box.) Ownership of a
  // computer is meaningless without a user identity, so a hub other machines can
  // reach always requires one.
  const hubAuthRequired = switches.requireLogin
  // Fail CLOSED (B11). A hub whose auth failed to initialize must not fall back to
  // serving every client unauthenticated. Computers already fail closed here (a
  // broken auth DB makes enroll unavailable rather than unauthenticated); clients
  // do too.
  assertAuthLoaded(hubAuthRequired, hubAuth)
  // Fail CLOSED (B18): a login hub whose computer startup failed has no project-folder
  // host, and a folder would then be recorded on the hub's own disk.
  assertComputersReady(hubAuthRequired, {
    folderHost: getProjectFolderHost() !== null,
    initError: composition.computersInitError
  })
  // Read once: it changes only at a boot that swapped a restore in (above).
  const dataGeneration = readDataGeneration(dataRoot)
  setHubDescribeDeps({
    getAuthRequired: () => hubAuthRequired,
    getSwitches: () => switches,
    getDataGeneration: () => dataGeneration
  })
  // Gate all (non-open) tRPC procedures on a verified principal when this hub
  // enforces auth. Off → inert pass-through (byte-identical).
  setAuthGate(() => hubAuthRequired)

  // Break-glass (break-glass.ts, O-9/O-23): close whatever an earlier run left open —
  // its account (a crash mid-session), break-glass v1's password accounts and v1's
  // `hub.break-glass.json` — before the hub serves anything. FATAL on failure: a hub that
  // cannot close emergency access must not serve. Login-required hubs only; the desktop
  // app's hub does no I/O here.
  if (hubAuthRequired && hubAuth) {
    await composition.breakGlass.closeAtBoot(dataRoot)
  }

  // A hub that requires login must not come up unusable by the operator who just
  // started it. Creates the first user on first boot only, prints the credentials
  // once, and leaves them in a 0600 file `slay` reads on this box.
  //
  // Not with password sign-in off (T-10): a generated password nobody could use, in a
  // file and in the log. Not on a hub with Entra sign-in either: its accounts come
  // from Entra and admin only from the `SlayZone.Admin` app role (O-4), so an owner
  // minted here would be exactly the admin that rule excludes. Users sign in through
  // Entra; the first admin is whoever first signs in holding the app role. (A hub
  // that requires login with password off has Entra on — B2 — so the first condition
  // only restates the second there; it is the one that names the switch.)
  //
  // A hub other machines can reach writes and logs no generated secret (T-11): its
  // owner's password derives from the auth secret B14 put in env, and no file is kept.
  if (hubAuthRequired && hubAuth && switches.enablePassword && !boot.ssoActive) {
    try {
      await ensureBootstrapOwner(
        hubAuth,
        dataRoot,
        (m) => log(m),
        boot.reachable ? { derivePasswordFrom: process.env.SLAYZONE_HUB_AUTH_SECRET ?? '' } : {}
      )
    } catch (err) {
      // A hub with no owner is still a correctly-secured hub — the operator can
      // add one with `slay hub users add`. Do not fail the boot over convenience.
      log(
        `[slayzone] could not provision a bootstrap owner: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  // T-16: unowned projects (an upgrade, or created while login was off) and the
  // pre-login settings rows go to the first admin — after the accounts above are
  // settled, before the hub listens. No-op without login, and once done.
  try {
    await backfillOwnership({ db, hubAuth, requireLogin: hubAuthRequired, log })
  } catch (err) {
    // Unowned projects are refused to every user, never shown to all, so a failed
    // pass loses nothing; the next boot retries.
    log(
      `[ownership] backfill failed, retried next boot: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  // Chromium-fork OAuth deep-link bridge. The C++ shell forwards
  // `slayzone://auth/callback` to this Unix socket (auth:deep-link); we parse the
  // code and emit it on `authEvents`, which the `app.auth.onCallback` tRPC
  // subscription fans out to the renderer. Standalone (fork) only — the Electron
  // host owns the deep-link itself, so there is no chromium shell to talk to.
  let sidecarSocket: SidecarSocketServer | null = null
  if (!supervised) {
    sidecarSocket = startSidecarSocketServer({
      log,
      onAuthDeepLink: (url) => {
        const callback = parseAuthCallbackUrl(url)
        if (callback) getAuthEvents().emit('callback', callback)
      }
    })
  }

  // /health doubles as the multi-hub discovery channel: `slay hub ls` probes the
  // hub port block and builds its table from these fields, so a hub is only
  // findable/addressable if it reports them. Identity fields are served to
  // loopback callers only (see handleHealth). `computersConnected` is a getter so it
  // tracks the live gateway rather than freezing at boot.
  const state: HealthState = {
    ready: false,
    port: 0,
    startedAt: Date.now(),
    dbPath,
    name: resolveHubName(),
    root: getSlayzoneHomeDir(),
    pid: process.pid,
    supervised,
    // Who this hub belongs to, for local callers on a machine several OS users share
    // (one loopback for all): `slay` keeps to its own user's app by these two.
    user: currentOsUser(),
    // Same bit db.ts picks the dev database filename with.
    dev: process.env.SLAYZONE_DEV === '1',
    // Same bit `hub.describe` reports over /trpc — mirrored on /health so a
    // client can learn "this hub needs a sign-in" without opening a socket. This
    // is where `slay` reads it; `supervised` says nothing about login.
    authRequired: hubAuthRequired,
    // Every switch, for the same reason (and for `slay hub ls`).
    switches,
    // B13 — gates the host-describing fields behind "no proxy in the path".
    reachable: boot.reachable,
    // The native app's SSO sign-in is served exactly where `appSignIn` below is. The
    // field keeps its name (`microsoft`) for older clients, whatever the provider;
    // `ssoLabel` is what clients call the sign-in (Microsoft or SSO).
    appSignIn: { microsoft: hubAuth !== null && boot.ssoActive },
    ...(hubAuth && boot.ssoActive ? { ssoLabel: ssoDisplayLabelOf(hubAuth) } : {}),
    // `listUsableComputers`, NOT `listComputers` — its own docstring names itself the
    // single authority for "can this computer do work right now?" and warns that the
    // raw map means only "socket is open", including a computer that has stopped
    // responding but not yet been reaped. `/health.computersConnected` is read as a
    // READINESS gate (an e2e worker waits on it before dispatching), so the raw
    // count reports `connected: true` for a computer that cannot take work — the
    // symptom recorded in e2e/global-setup.ts: a fresh worker's gate satisfied in
    // ~14ms by a computer that process never spawned, which then dies mid-test.
    computersConnected: () => computerGateway?.listUsableComputers().length ?? 0
  }

  // The hub always listens plain http/ws. It never terminates TLS: a hub that other
  // machines reach sits behind a front end that does (Azure's, Caddy, nginx), and
  // clients dial that front end's public address with https/wss (rule A1). `/trpc`
  // (clients) and `/computers` (computers) ride the ONE listener below, demuxed by
  // path.

  // Who the client is (T-22): the TCP peer, unless the peer is a front end listed in
  // SLAYZONE_HUB_TRUSTED_PROXIES — then the client that front end names in
  // X-Forwarded-For (the rule is in client-address.ts). Resolved ONCE, first thing, for
  // every request and every upgrade below, and read back with `clientAddress(req)` by
  // everything that records it: the audit context (tRPC, REST, `/api/auth/*`), the
  // computer gateway, better-auth (through CLIENT_ADDRESS_HEADER) and rate limits.
  // B15 validated the list. Empty = trust nobody = the peer (the desktop app's hub).
  const trustedProxiesRead = readTrustedProxies(process.env)
  const trustedProxies = trustedProxiesRead.ok ? trustedProxiesRead.value : NO_TRUSTED_PROXIES
  // The front-door flood limits (flood-limits.ts): web-login, break-glass redemption and
  // /trpc upgrades, per client address. Same switch as the limits composeServer wired.
  const floodGuard = createHubFloodGuard({ enabled: boot.reachable })
  const trustedProxiesWarning = trustedProxiesBootWarning(boot.publicAddress, trustedProxies)
  if (trustedProxiesWarning) {
    process.stderr.write(`${trustedProxiesWarning}\n`)
    log(trustedProxiesWarning)
  }

  // Which page a browser request comes from. `loopbackBind` means "reachable ONLY from
  // this machine": it listens on loopback AND publishes no public address. The second
  // half matters — a loopback hub behind a same-box reverse proxy is the internet's
  // browser, and must not be handed the local-client allowances (file://, chrome://,
  // "null", localhost). A hub other machines can reach accepts only its own configured
  // public origin (plus SLAYZONE_HUB_ALLOWED_WEB_ORIGINS).
  const loopbackBind = !boot.reachable
  const allowedWsOrigins = resolveAllowedWebOrigins()
  const browserGuard: BrowserGuardOptions = {
    loopbackBind,
    supervised,
    requireLogin: switches.requireLogin,
    allowedOrigins: allowedWsOrigins,
    publicHosts: publicHostsOf(boot.publicAddress, allowedWsOrigins)
  }
  // The web shell's session cookie (T-13) authenticates a `/trpc` socket or a
  // state-changing request only from the hub's own page — see ws-origin.ts.
  const isCookieOriginAllowed = (req: IncomingMessage): boolean =>
    cookieOriginDecision({
      origin: req.headers.origin,
      host: req.headers.host,
      loopbackBind,
      allowedOrigins: allowedWsOrigins
    }) === 'accept'
  // `Secure` exactly when the public address is https (web-sessions.ts).
  const secureCookie = webSessionCookieSecure(boot.publicAddress)
  // The web shell's session routes (status, sign-out) — login-required hubs only, so
  // the desktop app's hub serves none of it (those paths reach better-auth's 404 there).
  const webSessionRoutes =
    hubAuthRequired && hubAuth
      ? createWebSessionRoutes({
          getAuth: () => hubAuth,
          db,
          secureCookie,
          isCookieOriginAllowed,
          // The sockets that rode the ended session close now, not at the next sweep.
          onSignedOut: () => {
            void composition.trpcConnections.revalidateAll().catch(() => {
              /* the periodic sweep (trpc-connections.ts) still closes them */
            })
          }
        })
      : null
  // The web shell's sign-in through Entra (T-13, hub-auth `web-sign-in.ts`): Entra hubs
  // only, like the device page. It mints the browser's scoped session; the cookie the
  // browser still holds names the session that replaces.
  const webSignIn =
    hubAuth && boot.ssoActive
      ? createWebSignIn(hubAuth, {
          mint: async (userId, req) => [
            (
              await mintBrowserWebSession(hubAuth, db, userId, {
                secure: secureCookie,
                replacing: parseCookieHeader(req.headers)[WEB_SESSION_COOKIE_NAME]
              })
            ).setCookie
          ]
        })
      : null
  // The native app's sign-in through Entra (hub-auth `app-sign-in.ts`): Entra hubs only,
  // like the web sign-in (and advertised on /health as `appSignIn.microsoft`). The app's
  // auth session ends on a `slayzone://` redirect carrying a single-use, PKCE-bound code
  // the app trades at `/api/auth/app-sso/token` for a session token.
  const appSignIn = hubAuth && boot.ssoActive ? createAppSignIn(hubAuth, { secureCookie }) : null
  // AI-app connectors (hub-auth `mcp-oauth.ts`): the Claude app signs in to `/mcp` with
  // OAuth. Built only with `SLAYZONE_HUB_ENABLE_MCP_OAUTH=1`, login required and a public
  // address (composition.ts); everywhere else none of its paths exist.
  const mcpOAuthActive = hubAuth !== null && mcpOAuthConfigOf(hubAuth) !== null
  const mcpOAuthPages =
    hubAuth && mcpOAuthActive
      ? createMcpOAuthPages(hubAuth, {
          passwordEnabled: switches.enablePassword,
          sso: boot.ssoActive ? { signInOrigin: new URL(ENTRA_AUTHORITY).origin } : null,
          secureCookie
        })
      : null
  // Settings → Connected apps: the caller's own connections (api `hub.connections`).
  setMcpConnectionsDeps(
    hubAuth && mcpOAuthActive
      ? {
          list: (userId) => listMcpConnections(hubAuth, userId),
          revoke: (userId, clientId) => revokeMcpConnections(hubAuth, userId, 'revoked', clientId)
        }
      : null
  )

  // Single muxed server: /health (pre-express, stays alive even if the express
  // stack wedges) + Electron-only REST reverse-proxied to the desktop app (when
  // supervised) + `/api/auth/*` → hub-auth (RAW body) + /api/* + /mcp via express.
  // `/trpc` + `/computers` WS upgrades are demuxed in the `upgrade` handler below.
  //
  // Everything past /health rides the same bearer gate as `/trpc` (see
  // rest-auth.ts). Inert when the hub doesn't enforce auth: `restAuthAction`
  // short-circuits to 'allow' with no verify call. `/api/browser/*` now runs in
  // THIS process (it drives arbitrary JS eval in a real browser view, so it is the
  // last thing that should be reachable unauthenticated) rather than being piped
  // onward to an unauthenticated loopback listener on the desktop.
  // What the hub says of one /trpc socket, for an app judging a silent one
  // (trpc-socket-status.ts). Behind the bearer gate below; on a login hub only for the
  // asking account's sockets.
  const trpcSocketStatus = createTrpcSocketStatus<WebSocket>({
    ownerOf: (socket) => composition.trpcConnections.userOf(socket)
  })
  const dispatchRequest = (req: IncomingMessage, res: ServerResponse): void => {
    // One path, one route: a `.`/`..` segment would read as one route to the hub's own
    // checks and as another to better-auth (rest-auth.ts hasDotSegment).
    if (hasDotSegment(req.url ?? '')) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Bad request path' }))
      return
    }
    // E2E-only raw SQL. Off unless PLAYWRIGHT=1.
    //
    // This is `withRestAuth`'s `next`, so it runs BELOW the bearer gate — the old
    // comment here claimed the opposite. The distinction matters: on a supervised
    // hub the gate is off and the harness reaches this with no bearer (the case
    // that comment was describing), while on a standalone hub `/api/dev/*` is an
    // ordinary `/api/` path and must present one like anything else. Three
    // independent conditions therefore have to hold before a byte of SQL runs:
    // PLAYWRIGHT=1, a loopback bind (asserted at boot), and a loopback peer
    // (checked inside `handleDevSql`) — plus the gate whenever it is on.
    if (
      handleDevSql(db, req, res, {
        getGateway: () => computerGateway,
        resetForTest: composition.resetForTest,
        checkPrsNow: composition.checkPrsNow
      })
    )
      return
    // Computer transport: `/api/auth/*` goes to the hub-auth express app BEFORE the
    // mcpRest stack, which applies `express.json()` — better-auth needs the raw
    // body. Present whenever hub-auth built (always, barring init failure).
    //
    // EXCEPT `/api/auth/web-login`: that route is OURS (`registerWebLoginRoute`),
    // mounted on `mcpRest.app`, not better-auth's `authApp` — better-auth has no
    // route by that name, so routing it here would 404 it against authApp and
    // never let mcpRest.app's own registration see the request at all. This
    // was exactly that bug: the entire scoped web-session login path was
    // unreachable in a real running hub until this carve-out existed.
    const authPath = (req.url ?? '').split('?')[0]
    // Break-glass redemption is OURS too (break-glass.ts), and only exists while
    // break-glass does (login required); otherwise the path falls through unchanged.
    if (authPath === BREAK_GLASS_PATH && composition.breakGlass.enabled()) {
      handleBreakGlassRequest(composition.breakGlass, req, res)
      return
    }
    // The web shell's session routes and Entra sign-in are OURS too (T-13), and so is the
    // native app's sign-in. Null on a hub without them, so their paths fall through
    // unchanged. The app's code exchange reads a small JSON body itself (capped at 4 KiB).
    if (webSessionRoutes?.(req, res)) return
    if (webSignIn?.(req, res)) return
    if (appSignIn?.(req, res)) return
    // AI-app connectors: the sign-in and consent pages (outside `/api`; they check their
    // own session and Origin), then the provider's routes — the few a client uses go to
    // better-auth (discovery at the root included), the rest are never served.
    if (mcpOAuthPages?.(req, res)) return
    const mcpOAuthRoute = authApp && mcpOAuthActive ? mcpOAuthRouteOf(authPath) : null
    if (mcpOAuthRoute === 'blocked') {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not found' }))
      return
    }
    // Authorize never sees the browser's cookies or a bearer, so it never finds a session and
    // always sends the person through the hub's own sign-in + consent pages: nothing is
    // ever issued to a client silently (mcp-oauth.ts).
    if (mcpOAuthRoute === 'authorize') stripAuthorizeCredentials(req.headers)
    if (authApp && mcpOAuthRoute && !authPath.startsWith('/api/auth/')) {
      authApp(req, res)
      return
    }
    if (authApp && authPath.startsWith('/api/auth/') && authPath !== '/api/auth/web-login') {
      // The apiKey plugin's CLIENT routes are never served. `mintComputerApiKey`
      // calls `auth.api.createApiKey` in-process (the server branch), so nothing
      // in SlayZone needs them over HTTP — while `POST /api/auth/api-key/create`
      // accepts a session plus arbitrary metadata, which is how an ordinary
      // account holder could mint a credential naming someone else's computer.
      // `verifyComputerApiKey`'s `referenceId` check already refuses such a key;
      // this closes the door rather than relying solely on the far end noticing.
      if (authPath.startsWith('/api/auth/api-key/')) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'Not found' }))
        return
      }
      // better-auth reads the raw body with no limit of its own: cap it first.
      if (!guardAuthRequestBody(req, res)) return
      authApp(req, res)
      return
    }
    // The web shell's static bundle + SPA fallback. Reachable regardless of
    // `hubAuthRequired` — `restAuthAction` (rest-auth.ts) already resolves
    // every non-`/api`/`/mcp` path to 'allow' unconditionally, and the shell
    // IS the login screen, so it must load with no credential at all. Absent
    // `dist/web/` (dev, or a build that skipped it) returns false untouched,
    // falling through to mcpRest's own 404 exactly as before this shipped.
    //
    // Served on every hub. It used to be gated on `remote || supervised` so a
    // browser session's scoped token — a real bearer, sent on every request — never
    // rode plain `http://` over a network. That worry is now answered where it
    // belongs: a hub that other machines can reach is refused at boot unless it has
    // a public address (B3), which clients dial with `https://` through the front
    // end that terminates TLS (A1); a hub nobody else can reach is on loopback.
    // `main.tsx` skips `LoginScreen` and connects with no token whenever `/health`
    // reports `authRequired: false`, the same "just connect" shape desktop/CLI
    // clients use against a login-less hub.
    // Outside `/api`, so the gate let it through like the web shell: the page checks its
    // own session (a fresh Entra one, from the cookie) and the forms' Origin.
    if (devicePage?.(req, res)) return
    if (
      trpcSocketStatus.handle(req, res, {
        authRequired: hubAuthRequired,
        userId: restPrincipalOf(req)?.userId ?? null
      })
    )
      return
    if (handleWebAssets(WEB_ROOT, req, res)) return
    mcpRest.app(req, res)
  }
  let cliRelay: ReturnType<typeof createHubCliRelay> | null = null
  const authGatedDispatch = withRestAuth({
    resolveInternalPrincipal: (req) => cliRelay?.principalOf(req),
    getHubAuthRequired: () => hubAuthRequired,
    getSsoActive: () => boot.ssoActive,
    getMcpOAuthActive: () => mcpOAuthActive,
    // Off: every password route answers 403 HUB_PASSWORD_DISABLED before the gate (T-10).
    getPasswordEnabled: () => switches.enablePassword,
    getHubAuth: () => hubAuth,
    getDb: () => db,
    getBreakGlass: () => composition.breakGlass,
    isCookieOriginAllowed,
    next: dispatchRequest
  })
  // No browser page may drive the hub except its own (browser-request-guard.ts): never a
  // page inside SlayZone's browser panel, another site, or a rebound hostname. On EVERY
  // path but /health, in any spelling express routes — it fails closed.
  const gatedDispatch = (req: IncomingMessage, res: ServerResponse): void => {
    const refusal = httpRequestRefusal(req, browserGuard)
    if (refusal) {
      securityEvent({
        event: 'authz.denied',
        outcome: 'denied',
        actor: null,
        ip: clientAddress(req),
        route: routeOf(req.method, req.url),
        detail: {
          reason: refusal.reason,
          origin: req.headers.origin ?? null,
          host: req.headers.host ?? null
        }
      })
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: refusal.message, reason: refusal.reason }))
      return
    }
    authGatedDispatch(req, res)
  }
  const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
    adoptClientAddress(req, trustedProxies)
    // /health answers BEFORE the gate: a liveness probe has no credentials, and
    // it must keep answering even when auth is misconfigured.
    if (handleHealth(state, req, res)) return
    if (floodGuard.refuseRequest(req, res)) return
    if (handleUpgradeStatus(req, res)) return
    gatedDispatch(req, res)
  }
  // Every response gets the security headers here, whichever handler writes it.
  const httpServer = createServer(
    withSecurityHeaders(handleRequest, {
      publicAddress: boot.publicAddress,
      telemetry: switches.enableTelemetry
    })
  )
  cliRelay = createHubCliRelay({
    computer: async (id) =>
      (await db.get<{ owner_user_id: string | null; revoked_at: string | null }>(
        'SELECT owner_user_id, revoked_at FROM computers WHERE id = ?',
        [id]
      )) ?? null,
    // The computer's credential stays automation (verified by the gateway); the HUMAN
    // owner it acts for passes the same IdP-role gate as a session (hub-auth
    // authorizeDelegatedHuman: persisted mode, current grant, fresh evidence).
    account: async (id) => (hubAuth ? relayOwnerAccount(hubAuth, id) : null),
    // Relayed requests reach the hub through the computer gateway, not a browser: the
    // computer's relay demands a per-task bearer and forwards an allow-list of headers
    // (no Origin, Sec-Fetch-*, cookies; Host is its own fixed "relay"). The browser-page
    // guard is for this hub's own socket.
    dispatch: authGatedDispatch
  })
  computerGateway?.setCliRelayHandler(cliRelay.request)
  computerGateway?.events.on('computer-disconnected', ({ computerId }) =>
    cliRelay?.disconnect(computerId)
  )

  // Reject cross-origin WS upgrades — see ws-origin.ts for the full reasoning.
  // The decision is a pure, unit-tested function; this is only the wiring. A hub that
  // other machines can reach accepts only no-Origin (non-browser) callers plus its own
  // configured public origin (`loopbackBind` / `allowedWsOrigins`, defined above).

  // Both WS endpoints ride the ONE `httpServer` as `noServer` handlers, demuxed by
  // path in the single `upgrade` listener below. A `server`-bound WSS would destroy
  // any socket whose path it doesn't own, so two endpoints on one server MUST both
  // be `noServer` + hand-demuxed. `noServer` also means `verifyClient` is never
  // invoked — the `/trpc` origin guard is applied inline in the demux instead (see
  // below).
  //
  //   /trpc      — clients (renderer / federated hubs), origin-guarded.
  //   /computers — computers (non-browser), NO origin allowlist (authenticated by the
  //                computer protocol: enroll/hello frames + join token). Its receive
  //                limit IS the gateway's frame limit, which the computer's sender
  //                honours — so an oversized reply fails one request, not the socket.
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: wsCompression })
  const computerWss = computerGateway
    ? new WebSocketServer({
        noServer: true,
        maxPayload: computerGateway.maxFrameBytes,
        perMessageDeflate: wsCompression
      })
    : null
  httpServer.on('upgrade', (req, socket, head) => {
    adoptClientAddress(req, trustedProxies)
    const pathname = (req.url ?? '').split('?')[0]
    if (pathname === '/trpc') {
      // Flood limits first (T-26, flood-limits.ts): cheapest, and they bound the audit
      // lines a flood of refused origins below could write.
      const admission = floodGuard.admitTrpcUpgrade(req)
      if (!admission.ok) {
        refuseUpgrade(socket, admission.status, admission.retryAfterSec)
        return
      }
      // Origin guard (was verifyClient; noServer skips it). A drive-by web page or
      // DNS-rebind must not reach the full app router — native/loopback origins only.
      const origin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin
      const refusal = trpcUpgradeRefusal(req, browserGuard)
      if (refusal) {
        // A browser page from another origin, a panel page or a DNS rebind tried to open
        // the full app router — the signature this guard exists for, so it is audited (T-03).
        securityEvent({
          event: 'authz.denied',
          outcome: 'denied',
          actor: null,
          ip: clientAddress(req),
          route: routeOf(req.method, req.url),
          detail: { reason: refusal.reason, origin: origin ?? null, host: req.headers.host ?? null }
        })
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        admission.track(ws)
        wss.emit('connection', ws, req)
      })
    } else if (pathname === '/computers' && computerWss && computerGateway) {
      // Unauthenticated-socket caps (T-26, hub-gateway.ts `admitUpgrade`), asked before
      // the upgrade so a refused one allocates nothing. Inert where the hub turned them
      // off (`floodLimits` above). `handleUpgrade` calls back in this same tick, so the
      // gateway's count cannot move between the answer and the adoption.
      const peer = { ip: clientAddress(req) }
      const admission = computerGateway.admitUpgrade(peer)
      if (!admission.ok) {
        refuseUpgrade(socket, admission.status, admission.retryAfterSec)
        return
      }
      computerWss.handleUpgrade(req, socket, head, (ws) =>
        computerGateway.handleConnection(ws, peer)
      )
    } else {
      // No handler owns this path — reject rather than leave the socket dangling.
      socket.destroy()
    }
  })
  // A window's warm-pool tab counts are dropped once its last socket is gone for good
  // (a closed window never reports empty counts) — see warm-window-sockets.ts.
  const warmWindowSockets = createWarmWindowSockets({ clearWindow: clearWindowTabCounts })
  // The socket context (trpc-socket-context.ts): window id, the principal verified when
  // this hub enforces auth (login off: none, byte-identical to trusted loopback), and on
  // an authenticated socket the per-operation persisted check (`principalLive`).
  const createTrpcContext = createHubTrpcContext({
    hubAuthRequired,
    hubAuth,
    db,
    connections: composition.trpcConnections,
    isCookieOriginAllowed,
    trackWindow: (windowId, socket) => warmWindowSockets.track(windowId, socket),
    extra: { dataRoot, automationEngine: composition.automationEngine, slack: composition.slack }
  })
  const wssHandler = applyWSSHandler({ wss, router: appRouter, createContext: createTrpcContext })
  // Pings every /trpc socket and terminates one silent for the heartbeat window, so a
  // half-dead socket no longer keeps its subscriptions and the hub's listeners (see
  // trpc-socket-heartbeat.ts; matches /computers). A reaped socket leaves one
  // diagnostic line: its account, its client address, how long it was silent.
  const trpcSocketPeers = new WeakMap<WebSocket, { ip: string | null }>()
  const trpcHeartbeat = createTrpcSocketHeartbeat<WebSocket>({
    onReap: (socket, silentMs) => {
      const peer = trpcSocketPeers.get(socket)
      recordDiagnosticEvent({
        level: 'warn',
        source: 'server',
        event: 'trpc.socket_reaped',
        message: `terminated a /trpc socket silent for ${String(silentMs)}ms`,
        payload: {
          actor: composition.trpcConnections.userOf(socket),
          ip: peer?.ip ?? null,
          silentMs
        }
      })
    }
  })
  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    trpcSocketPeers.set(socket, { ip: clientAddress(req) })
    trpcHeartbeat.track(socket)
    trpcSocketStatus.track(socket, req.url)
  })

  // PORT RESOLUTION. An explicit port (cfg / SLAYZONE_HUB_LISTEN_ADDRESS) binds verbatim
  // and fails loud on collision — that loudness is the point of the fixed
  // supervised ports. With NO port named, walk the hub port block instead of
  // taking an OS-assigned ephemeral one: `slay hub ls` discovers hubs by probing
  // that block, so an out-of-block hub is invisible to it. An explicit `:0` still
  // means "OS-assigned" per the hub address grammar (hub-addr.ts) and is
  // honored — such a hub is deliberately un-discoverable.
  const requestedPort = cfg.port ?? getTrpcPort()
  let actualPort: number
  if (requestedPort === undefined) {
    actualPort = await bindInHubPortBlock(httpServer, host)
  } else {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: unknown): void => {
        httpServer.off('error', onError)
        reject(err)
      }
      httpServer.once('error', onError)
      httpServer.listen(requestedPort, host, () => {
        httpServer.off('error', onError)
        resolve()
      })
    })
    const addr = httpServer.address()
    actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort
  }
  state.port = actualPort
  state.ready = true
  bootSteps.step('listening')
  composition.setBoundPort(actualPort)

  // Computer `/computers` rides the SAME listener as `/trpc` (bound above) — no
  // separate port to claim, no separate bind to fail. Feed the computers registry the
  // `ws(s)://…/computers` URL so `mintJoinToken` embeds it (A2): the public address
  // when one is set (a front end terminates TLS there, so `wss://` for any non-loopback
  // host), else the loopback address the hub is bound to. No certificate fingerprint
  // goes into the token — the hub presents no certificate of its own, so there is
  // nothing for a computer to pin.
  //
  // The computer URL's port is the hub port (stable via claimServerPort /
  // SIDECAR_FIXED_PORT), so the computer credential key (hubHostFromUrl → host_port)
  // stays stable across reboots WITHOUT a dedicated computer-port persistence layer.
  if (computerGateway) {
    const computerHubUrl = deriveComputerHubUrl({
      host,
      port: actualPort,
      publicAddress: boot.publicAddress
    })
    if (computerHubUrl) {
      composition.setComputerListenerInfo({ hubUrl: computerHubUrl })
      log(`computer transport ready on ${computerHubUrl}`)
    } else {
      // Defensive: boot rule B8 already refuses a malformed public address.
      // `mintJoinToken` then throws a clear "hub url unset" until fixed — the
      // /trpc path is unaffected.
      recordDiagnosticEvent({
        level: 'error',
        source: 'server',
        event: 'computer.hub_url_underivable',
        message: 'computer transport URL could not be derived (check SLAYZONE_HUB_PUBLIC_ADDRESS)'
      })
      log('computer transport URL could not be derived — computer enroll unavailable')
    }
  }
  // Agents spawned BY this process discover their hook endpoint via this global.
  ;(globalThis as Record<string, unknown>).__serverPort = actualPort
  // Slice 9 live cutover: the side-car is now the discoverable backend — the CLI,
  // agents, and external MCP resolve `settings.server_port` to reach HERE
  // (the host's REST runs with writePort:false). Single writer of this key —
  // guarded against clobbering a still-live sidecar (plans/sidecar-staleness.md
  // Phase 4, see port-claim.ts).
  await claimServerPort(db, host, actualPort, log)
  log(`listening on http://${host}:${actualPort} (/trpc + /health + /api + /mcp)`)
  bootSteps.step('port claimed')

  // Audit (T-10): a hub that requires login records how it can be signed in to at each
  // boot. Not on a hub with login off (the desktop app's), which has no sign-in.
  // Break-glass is not a sign-in method here: it is opened while the hub runs, and
  // audited as `auth.break_glass.*` (break-glass.ts).
  if (hubAuthRequired) {
    securityEvent({
      event: 'hub.boot',
      outcome: 'success',
      actor: null,
      ip: null,
      route: null,
      targetKind: 'hub',
      detail: {
        methods: [
          ...(switches.enablePassword ? ['password'] : []),
          ...(boot.ssoActive ? ['sso'] : [])
        ]
      }
    })
  }

  // The break-glass channel (hub-admin-socket.ts): the operator's `slayzone-hub
  // break-glass` reaches this running hub through it. Opened once the hub serves, on
  // login-required hubs only. Unavailable (logged) rather than fatal: sign-in itself is
  // untouched without it.
  let adminSocket: HubAdminSocket | null = null
  if (hubAuthRequired && hubAuth) {
    const socketPath = resolveHubAdminSocketPath(dataRoot)
    adminSocket = socketPath
      ? await startHubAdminSocket({ socketPath, breakGlass: composition.breakGlass, log })
      : null
    if (!socketPath) log(`[slayzone] break-glass unavailable: no socket path under ${dataRoot}`)
  }

  // Boot canary: records THIS process's build identity so the running sidecar's
  // code is visible in the diagnostics DB (plans/sidecar-staleness.md). Also the
  // proof that sidecar diagnostics persistence is wired (composeServer bound the
  // diagnostics DB above) — a missing sidecar.boot event ⇒ a stale sidecar.
  const build = getServerBuildInfo()
  log(`build ${build.buildId}`)
  recordDiagnosticEvent({
    level: 'info',
    source: 'server',
    event: 'sidecar.boot',
    message: `sidecar ${build.buildId} on :${actualPort}`,
    payload: {
      buildId: build.buildId,
      commit: build.commit,
      builtAt: build.builtAt,
      pid: process.pid,
      port: actualPort,
      dbPath,
      supervised,
      switches,
      // ms from startServer() entry; processUptimeMs adds module load before it.
      bootTimings: {
        ...bootSteps.summary(),
        processUptimeMs: Math.round(process.uptime() * 1000)
      }
    }
  })
  // Force the batch out now: the boot canary is `info` (not the error level that
  // auto-flushes), and a sidecar that crashes/exits inside the flush window is
  // exactly the stale/crash-loop case we need it for. Awaited: the write lands on
  // the diagnostics DB worker before boot continues.
  await flushWriteQueue()

  let stopped = false
  return {
    port: actualPort,
    host,
    dataRoot,
    dbPath,
    healthCheck: async () => state.ready,
    stop: async () => {
      if (stopped) return
      stopped = true
      computerGateway?.setCliRelayHandler(null)
      cliRelay?.close()
      // No new Slack requests while the hub goes down.
      composition.slack.stop()
      // FIRST, before anything that can fire a pty/chat exit handler. Closing the
      // computer gateway below disposes every session on that computer, and each exit
      // would otherwise record `terminal_tabs.agent_state = 'stopped'` — the exact
      // state the next boot reads to bring your agents back (`listAutoRestoreTasks`).
      // Every quit path funnels here: SIGTERM/SIGINT, parent-pipe close and the
      // ppid-reparent poll in bin.ts all call `handle.stop()`.
      beginTerminalShutdown()
      await composition.closeErasures()
      // The idle sweep must not arm countdowns on sessions being torn down.
      stopIdleChecker()
      // Kill the pool's pre-booted agents (billable, and nothing can adopt them once
      // this hub is gone) and stop it re-arming, before the gateway below closes.
      teardownAllWarm()
      state.ready = false
      if (sidecarSocket) {
        try {
          await sidecarSocket.close()
        } catch {
          /* ignore */
        }
      }
      // Break-glass ends with the process: no new grant, and an open session's account
      // is closed now rather than at the next boot.
      if (adminSocket) {
        try {
          await adminSocket.close()
        } catch {
          /* ignore */
        }
      }
      try {
        await composition.breakGlass.end('stop')
      } catch (err) {
        log(
          `[slayzone] break-glass: closing at stop failed, the next boot closes it: ${err instanceof Error ? err.message : String(err)}`
        )
      }
      mcpRest.dispose()
      try {
        wssHandler.broadcastReconnectNotification()
      } catch {
        /* ignore */
      }
      trpcHeartbeat.stop()
      try {
        wss.close()
      } catch {
        /* ignore */
      }
      // Terminate every computer connection + reject in-flight requests,
      // then close the computer WSS. No-op if the computer init failed (all null).
      if (computerGateway) {
        try {
          computerGateway.close()
        } catch {
          /* ignore */
        }
      }
      // `/computers` shares the one httpServer as a noServer WSS — close it to drop
      // the gateway sockets; there is no separate computer listener to close.
      if (computerWss) {
        try {
          computerWss.close()
        } catch {
          /* ignore */
        }
      }
      // A client that ignores the reconnect notice (a raw socket, a stuck tab) would
      // hold `httpServer.close` forever: `wss.close()` on a noServer WSS leaves its
      // clients open. Drop every socket — the reconnect notice already went out.
      for (const c of wss.clients) c.terminate()
      if (computerWss) for (const c of computerWss.clients) c.terminate()
      const closed = new Promise<void>((r) => httpServer.close(() => r()))
      httpServer.closeAllConnections()
      await closed
      // The gateway is closed: each computer's last heartbeat goes to its row while
      // the database is still open (heartbeats.ts keeps them in memory between writes).
      try {
        await flushComputerHeartbeats()
      } catch {
        /* the next boot's first heartbeat writes it */
      }
      if (ownsDb) {
        try {
          await db.close()
        } catch {
          /* ignore */
        }
      }
      rootLock?.release()
      if (ownsDiagnosticsRetention) stopRetentionScheduler()
      stallDetector.stop()
      // Drain buffered diagnostics before closing their DB — otherwise a clean
      // shutdown silently loses the tail of the write queue (batched `info`
      // events that never hit the flush interval).
      try {
        await flushWriteQueue()
      } catch {
        /* ignore */
      }
      try {
        await diagnosticsDb.close()
      } catch {
        /* ignore */
      }
      log('stopped')
    }
  }
}

/** Hostnames the hub is published under: its public address and allowed web origins. */
function publicHostsOf(
  publicAddress: string | null | undefined,
  origins: readonly string[]
): string[] {
  const hosts = new Set<string>()
  if (publicAddress) {
    const a = publicAddress.trim().toLowerCase()
    hosts.add(a.startsWith('[') ? a.slice(1, a.indexOf(']')) : a.replace(/:\d+$/, ''))
  }
  for (const o of origins) {
    try {
      hosts.add(new URL(o).hostname.toLowerCase().replace(/^\[|\]$/g, ''))
    } catch {
      /* resolveAllowedWebOrigins already dropped unparseable entries */
    }
  }
  return [...hosts]
}

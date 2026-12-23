# @slayzone/transport

The tRPC client: links, the boot singleton, multi-hub federation (`FederationProvider`,
`HubScope`), connect pacing/deadline, and the typed views domain code calls through.

## Hub connections

- `useHubConnection(hubId)` — a hub's socket state as the UI reads it (`idle` /
  `connecting`, with the error that ended the last attempt / `open`), from
  @trpc/client's own `connectionState`, not from pending queries
  (`src/client/hubConnection.ts`). The mobile app's "can't reach <hub>" banner reads it.
- A hub that leaves `FederationProvider`'s `hubs` (signed out) gets its socket closed
  (`closeHubClient`) and its QueryClient dropped, so a later sign-in starts fresh. Never
  the default hub. Desktop never shrinks `hubs` while running (adding a hub reloads the
  window, removing one relaunches), so this only fires in the mobile app.
- `connectHandshake.ts` bounds stuck handshakes. A successful health probe releases
  the existing retry wait through the patched client's `wakeReconnect()`; the pacer
  supplies the immediate retry hint. A hard deadline also releases that wait for one
  replacement, including without a probe; it grants no health-based probe bypass.
  A probe-deferred query preserves the retry hint because it created no socket.
  Hedge grace still doubles, and a failed replacement resumes normal backoff.
  The `@trpc/client` pnpm patch makes the retry loop's backoff sleep wakeable.
  `wakeReconnect()` brings the loop's own next attempt forward. An operation that
  needs the socket while the loop sleeps makes one extra (probed) attempt now instead
  of waiting out the backoff (up to 30s), at most one per backoff step; if it fails,
  the loop's schedule is unchanged, so the pacer's scheduled, unprobed attempt still
  happens. Each wait is full jitter, rand(0, min(30s, 1s·2^step)); a socket that
  opened but closed within 30s (not replaced, disposed or closed by a wake check)
  counts as a failed attempt, so a hub that drops sockets is not retried at 0ms. Since 11.29 tRPC itself keeps the
  current socket serving until its replacement opens, ignores superseded sockets and
  moves each subscription once. Recheck both module formats with
  `src/client/wsReconnect.test.ts` when updating tRPC; installs must apply the patch.
- `socketLiveness.ts` sends one paired PING (`sendPing`) for calls still waiting
  after 200 ms. Any incoming frame clears the check. Otherwise desktop asks the hub
  about THAT socket (`GET /api/trpc-sockets/status?sid=`, through main with the
  hub's bearer; `socketStatus.ts`): each socket carries a random `sid` and counts
  the frames it sent, so "the hub received the PING" means the socket works and its
  PONG is only queued behind a big frame. Only a socket the hub no longer knows, or
  whose PING never arrived with nothing left to send, is closed (4101) and its
  queries retried once (`connectDeadlineLink.ts`). Against a hub without the
  `trpc-socket-status` feature, or with no probe (web shell, mobile), a slow call
  never closes a socket: the keepalive and the wake check cover it. Mutations never
  replay and tRPC manages subscriptions.
- Wakes (`hostResume.ts`): desktop takes Electron `powerMonitor` resume/unlock via
  IPC and checks each socket (same per-socket verdict; older hub: 3 s of silence).
  Without host wake events a ticker freeze counts past 10 s visible, 75 s hidden.
  The network returning only nudges a waiting reconnect loop.
- The local hub back after a restart (`localHubUp.ts`): desktop main supervises it and
  tells every window its port once it serves; that hub's client connects at once instead
  of waiting out the backoff.
- Every close this client makes has its own code and reason (`socketCloseCodes.ts`,
  4100–4106), shown in Settings → Diagnostics → Hub connections.
- `hubCallStats.ts`: per hub and procedure, calls, errors, p50/p95 latency and
  received frame sizes (Settings → Diagnostics → Hub calls).
- Desktop-host procedures (`menu.*` and the host `app.*` routers listed in
  `src/shared/host-paths.ts`) run in the Electron host, reached only through the local
  hub's bridge. Every other hub's client forwards them to the local hub
  (`hostRouteLink`), so a pane in a remote hub's `HubScope` keeps Cmd+W, windows,
  shell, browser views etc. A new `app.*` router must be classified there
  (`apps/api/src/host-paths.test.ts` fails otherwise). No local hub → no forwarding.

## Typed views

There is ONE client runtime (`src/client/runtime.ts`): one `createTRPCContext`, one boot
singleton, one WebSocket + one QueryClient per hub. It is router-agnostic: typed against
`AnyTRPCRouter`, it never names a router.

Code reaches it through a **view** (`src/client/view.ts`), the runtime's own functions
re-typed for a router. A view creates nothing, so every view shares the same context,
socket and cache:

```ts
// a domain: packages/domains/<x>/src/client/trpc.ts
import { typedTrpc } from '@slayzone/transport/client'
import type { XMounts } from '../server/router' // type-only, erased from the bundle
export const { useTRPC, useTRPCClient, getTrpcClient } = typedTrpc<XMounts>()

// a domain that also calls a domain it depends on (downward only)
export const { useTRPC } = typedTrpc<XMounts & YMounts>()

// a domain that calls `app.*` routers: nested mounts name just those
// (`AppMetaMounts = { app: { meta: AppMetaRouter } }`, @slayzone/host-capabilities)
export const { useTRPC } = typedTrpc<XMounts & AppMetaMounts & AppShellMounts>()

// an app (depends on @slayzone/api): the whole router, plus its typed boot
export const { useTRPC } = trpcFor<AppRouter>()
export const { initTrpcClient } = trpcBootFor<AppRouter>()
```

A view carries `useTRPC`, `useTRPCClient`, `getTrpcClient`, `getHubClient`,
`listHubClients`, `getClientForHub/Project/Task`, `useClientForProject/Task`. Everything
router-independent (`TrpcProvider`, `FederationProvider`, `HubScope`, `useHubId`,
`useSubscription`, `useQuery`, …) is still imported from `@slayzone/transport/client`.

**Why it is sound.** tRPC clients and option proxies are path-based: a call is
`path + input` on the wire, the router type exists only at compile time. A view typed
with a slice of the app router is correct exactly when the slice is mounted at the same
keys. `XMounts` is `{ <mount key>: XRouter }`, `typedTrpc` types the runtime as
`MountedRouter<XMounts>` (what `router(XMounts)` would build, `@slayzone/trpc-server`),
and `@slayzone/api`'s `router.ts` asserts, per migrated domain, that this equals the
`AppRouter` slice at those keys. A wrong key or a drifted type fails `pnpm typecheck`.

A mount may be nested and partial: `app` holds routers of many owners (meta, shell,
browser, …), each in its owning package (`app.ts` in api composes them at the same keys,
so wire paths never change), and `{ app: { meta: AppMetaRouter } }` is just `app.meta`.
`IsMountedSlice` (`@slayzone/trpc-server`) checks every router it names is the whole
router at that path; a plain-object level names a subset of keys.

## Migrating a domain

1. **Router.** `git mv packages/apps/api/src/routers/<x>.ts packages/domains/<x>/src/server/router.ts`
   (its test too, as `router.test.ts`; repoint its `run_harness` line in
   `packages/shared/test-utils/run-all.sh`). Import builders from `@slayzone/trpc-server`
   and the domain's own server code relatively. A host dep it read from api's
   `app-deps.ts` moves with it (or onto the context via `TrpcServerDeps` augmentation;
   see the trpc-server README); api re-exports any setter the hub wires. Add
   `@slayzone/trpc-server` (and `zod` if used) to the domain's `package.json`.
2. **Mounts.** In `router.ts`: `export type XRouter = typeof xRouter` and
   `export type XMounts = { <key>: XRouter }`, the key api mounts it at. Export both
   plus the router from `src/server/index.ts`.
3. **Compose.** api `router.ts`: import the router from `@slayzone/<x>/server`, keep its
   key, and add `AssertAppSlice<IsAppSlice<XMounts>>` to `DomainRouterSlices`.
4. **Client.** Add `src/client/trpc.ts` with `typedTrpc<XMounts & …deps' mounts>()` and
   switch the domain's client imports of `useTRPC`, `useTRPCClient`, `getTrpcClient`,
   `getHubClient`, `listHubClients`, `getClientFor*`, `useClientFor*`,
   `TrpcVanillaClient`, `HubWsClient` to it (`TRPCClient<MountedRouter<XMounts>>` for
   the client type). Nothing in the domain may still import those names from
   `@slayzone/transport/client`.
5. **Verify.** `pnpm -r --no-sort typecheck`, the moved router test, the domain's
   client tests, `pnpm lint:react-compiler`.

## End state (the cycle cut) — done

Transport has no whole-app view and no dependency on `@slayzone/api`; nothing in it
names `AppRouter`. Every caller types itself:

- a domain: `typedTrpc<ItsMounts & …deps' mounts>()` in its own `trpc.ts`;
- an app (`app`, `renderer-app`, `web-shell`): its own `trpcFor<AppRouter>()` view +
  `trpcBootFor<AppRouter>()` boot, depending on `@slayzone/api` (`chromium-shell`
  calls no procedure, it mounts `renderer-app`);
- transport internals use the runtime types: `FederationProvider`'s `ResolvedHub.ws`
  is `RuntimeHubWsClient` (its reader, `tasks`' `useTasksData`, re-types it with its
  view), `hubCapabilities` calls `hub.describe` through a structural type, and
  `testing`'s `createTrpcTest` is generic over the router.

`pnpm lint:workspace-cycles` (in `pnpm lint`) keeps the workspace graph acyclic.

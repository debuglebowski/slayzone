import { CHAT_HISTORY_DISPLAY_VERSION } from '@slayzone/terminal-contracts'
import { z } from 'zod'
import { HUB_SWITCH_DEFAULTS } from '@slayzone/platform'
import { SettingsService } from '@slayzone/settings-core/server'
import { router, publicProcedure, openProcedure, getAuthGate } from '@slayzone/trpc-server'
import { HUB_API_VERSION, HUB_FEATURES, MIN_CLIENT_API } from '@slayzone/trpc-server/api-version'
import type { ConnectionAuthState } from '@slayzone/trpc-server/connection-auth'
import { getAppDeps, getHubDescribeDepsOrNull } from '../app-deps'
import { hubUsersRouter } from './hub-users'
import { hubConnectionsRouter, hubErasureRouter } from '@slayzone/content-erasure/router'

/**
 * Hub router — the client-facing identity surface of a hub (multi-hub
 * federation).
 *
 * A "hub" is a full data server (owns a DB + all routers/auth). The desktop
 * client can connect to several at once; on connect it calls `hub.describe` to
 * learn the hub's stable identity + human label so it can reconcile the local
 * registry (detect a hub swapped behind a reused URL) and render a name.
 *
 * `describe` degrades gracefully so it works with multi_hub OFF and on the plain
 * local sidecar (no auth): the identity deps (`HubDescribeDeps`) are optional and
 * their fields fall back to a safe default when unwired. The label
 * is stored as a plain settings k/v (`hub_label`) — no migration — and defaults
 * to the app version's product name is left to the client; the hub only reports
 * a stored override.
 *
 * This is the `/trpc` (client↔hub) axis — deliberately distinct from the
 * `computers` router's `/computers` (hub↔computer) axis.
 */

const HUB_LABEL_KEY = 'hub_label'

export const hubRouter = router({
  users: hubUsersRouter,
  erasure: hubErasureRouter,
  connections: hubConnectionsRouter,
  /**
   * Intrinsic identity of THIS hub, for a connecting client. `authRequired`
   * reports whether `/trpc` enforces bearer auth (the `REQUIRE_LOGIN` switch);
   * `switches` reports every per-hub switch (login, password, SSO, processes,
   * integrations). `label` is the stored display-name override or null.
   *
   * No certificate fingerprint: the hub never terminates TLS or presents a
   * certificate of its own (a front end does), and clients verify that front end's
   * certificate the normal way. The former always-null `fingerprint` field is gone;
   * no client ever read it.
   *
   * `scopes` are what the scope gate checks for THIS caller (`scopes.ts`): null when
   * the gate is off (a hub without login) or there is no principal — nothing to check. A client checks them before a call the
   * scope gate would only refuse (`hubAllows`, #164) — the gate stays the boundary.
   *
   * `wire` lists the wire encodings this hub READS beyond plain superjson, so a
   * client sends them only to a hub that can: `compactBytes` = a `Uint8Array` in an
   * input may come as base64 (`bytes:base64`, `@slayzone/trpc-server/wire`). A hub
   * older than the field sends none, and the client keeps plain superjson for it.
   * Superseded by `features` (kept while a client that reads only `wire` is in the
   * support window, i.e. until `MIN_CLIENT_API` passes 1).
   *
   * `api` + `features` are the client ↔ hub API contract
   * (`@slayzone/trpc-server/api-version`): `api.version` is this hub's API version,
   * `api.minClient` the oldest client API it serves (older ones are refused with
   * `CLIENT_TOO_OLD`); `features` the optional features a client checks before using.
   * This procedure itself is the contract's anchor: never remove or retype a field.
   *
   * `dataGeneration` changes only when a backup restore replaced this hub's data (null
   * when unwired): every client reloads on a change (transport hubDataGeneration.ts).
   * Opaque — it says nothing about the restore.
   *
   * `auth` is what this hub made of the socket's credential (`ConnectionAuthState`,
   * `@slayzone/trpc-server/connection-auth`): `signed-in`, `none`, `refused` (sign in
   * again) or `pending` (not checked yet; the hub asks the client to reconnect once it
   * is). Null on a hub without login. A hub older than the field sends none: the client
   * reads `scopes` (null with `authRequired` = signed out) instead.
   */
  describe: openProcedure.query(async ({ ctx }) => {
    const deps = getHubDescribeDepsOrNull()
    const label = (await SettingsService.forDatabase(ctx.db).get(HUB_LABEL_KEY)) ?? null
    return {
      label,
      version: getAppDeps().appGetVersion(),
      authRequired: deps?.getAuthRequired() ?? false,
      switches: deps?.getSwitches() ?? { ...HUB_SWITCH_DEFAULTS },
      scopes: getAuthGate() ? (ctx.principal?.scopes ?? null) : null,
      auth: getAuthGate() ? connectionAuthStateOf(ctx) : null,
      api: { version: HUB_API_VERSION, minClient: MIN_CLIENT_API },
      features: [...HUB_FEATURES],
      dataGeneration: deps?.getDataGeneration?.() ?? null,
      wire: {
        compactBytes: true as const,
        toolPreviews: true as const,
        chatDisplay: CHAT_HISTORY_DISPLAY_VERSION
      }
    }
  }),

  /** Persist a display-name override for this hub (empty string clears it). */
  setLabel: publicProcedure
    .input(z.object({ label: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await SettingsService.forDatabase(ctx.db).set(HUB_LABEL_KEY, input.label.trim())
      return { ok: true as const }
    })
})

/** {@link ConnectionAuthState} of a socket on a hub that requires login. */
function connectionAuthStateOf(ctx: {
  principal?: unknown
  connectionAuth?: 'refused' | 'unavailable'
}): ConnectionAuthState {
  if (ctx.principal) return 'signed-in'
  if (ctx.connectionAuth === 'refused') return 'refused'
  if (ctx.connectionAuth === 'unavailable') return 'pending'
  return 'none'
}

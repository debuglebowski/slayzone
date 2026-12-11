/**
 * Multi-hub federation (client-side hub registry).
 *
 * A "hub" is a full data server: it owns a SQLite DB + all routers/auth. The
 * client can connect to several at once and merges their projects into one flat
 * rail. A project belongs to exactly one hub (the DB it lives in) — there is no
 * user-facing "active hub".
 *
 * The registry lives in the pre-boot `client.boot.json` (a hub can't store the
 * list of hubs — it may be down), so this contract is shared between the main
 * process (boot-config) and the renderer (via the `app:get-hub-registry` IPC).
 *
 * Lives in platform: `@slayzone/transport` (below every domain) and the preload
 * contract (`./electron-bootstrap-contract`) both need it.
 *
 * Type-only and dependency-free: also the lean `@slayzone/platform/hub-registry`
 * subpath, safe to import from renderer bundles.
 */
export type HubKind = 'local' | 'remote'

export interface HubEntry {
  /** Stable id — the `'local'` sentinel for the co-located sidecar; for a remote
   * hub `hub:<url>`, or `remote-legacy` for a migrated pre-multi-hub remote. */
  id: string
  kind: HubKind
  /** User-facing display name. */
  label: string
  /** Canonical ws(s)://host[:port]/trpc URL. Absent for local (resolved at
   * runtime from the live sidecar port). A remote wss:// hub's certificate is
   * verified the normal way (CA chain + hostname) — nothing is pinned. */
  url?: string
}

/**
 * One hub the desktop app is connected to, as the app's main process hands it to
 * the LOCAL hub over the capability bridge (`AppDeps.federationHubs`), so the local
 * hub can forward a `slay` call to it (`/api/federation/hubs/:hubId/*`).
 *
 * Carries the app's stored bearer for that hub: it crosses only the authenticated
 * desktop bridge and stays in the local hub's memory for one forwarded request. It
 * is never written anywhere and never returned to a caller — see {@link FederationHub}.
 */
export interface FederationHubCredential {
  id: string
  kind: HubKind
  label: string
  /** The hub's http(s) origin. Null for the local hub (the forwarder itself). */
  origin: string | null
  /** The app's sign-in for this hub. Null for the local hub and for a hub never signed in to. */
  token: string | null
}

/**
 * One hub as `GET /api/federation/hubs` lists it to the CLI: no credential.
 * `signedIn` is whether the app holds a sign-in for it (always true for local).
 */
export interface FederationHub {
  id: string
  kind: HubKind
  label: string
  origin: string | null
  signedIn: boolean
}

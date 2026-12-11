# Claude app connector (OAuth MCP on the hub)

Goal: a user adds their hub's `https://<hub>/mcp` as a custom connector in the Claude app
(web, desktop, mobile), signs in on the hub, approves, and Claude calls SlayZone tools as
that user. Later: a Verified directory listing with a per-user URL pattern, and a much
wider tool surface.

## Proven (POC, 2026-12-10)

Throwaway server (`~/mcp-oauth-poc`, not in the repo) on the hub's own stack: better-auth
1.7.25 + `@better-auth/mcp` + `@better-auth/cimd` 1.7.25, MCP SDK 1.32.2 stateless. The
real Claude app completed: discovery → authorize → login → consent → token → `tools/list`
→ `tools/call`.

Observed Claude behaviour:
- Registers by **CIMD** (`client_id=https://claude.ai/oauth/mcp-oauth-client-metadata`),
  not DCR. So DCR can stay off; CIMD must be on.
- Requests scopes from the resource metadata (`tasks offline_access`), sends `resource`.
- First tries MCP protocol `2026-07-28`; SDK 1.32 refuses it and Claude falls back. Works,
  but the SDK upgrade belongs on the list.
- Token calls come from `python-httpx`; MCP calls carry UA `Claude-User`.

## Phases

1. **OAuth provider in hub-auth.** Add `mcp()` + `cimd()` to `buildAuth`
   (`packages/domains/hub-auth/src/server/auth.ts`). `resource = <public hub URL>/mcp`.
   Pin both packages to the better-auth version. better-auth migrations add the
   `oauth*` tables. `disabledPaths: ['/token']` is required by the plugin; check nothing
   uses the jwt plugin's `/token` today (looks unused; it is gate-blocked anyway).
   Only on a hub with a public address + login required; the desktop hub keeps none.
2. **Routing + gate.** Serve `/.well-known/oauth-protected-resource[/mcp]` and
   `/.well-known/oauth-authorization-server/api/auth` (hub `server.ts`, web-assets
   reserved paths — the SPA fallback must not answer them). Open in `rest-auth.ts`,
   each by exact path with its own docstring: `oauth2/authorize`, `oauth2/token`,
   `oauth2/consent` (session-bound), `oauth2/revoke`, `jwks`. Keep `oauth2/register` and
   `oauth2/introspect` closed. Browser-request guard: token/discovery are called by
   Claude's servers (no Origin) — confirm they pass.
3. **Sign-in + consent pages.** The hub never hands a browser a full session (web
   sessions are scoped `szw_`). Decide how the authorize step sees "who is signed in":
   either the OAuth state rides our web-login/Entra/device flows and mints the code
   server-side, or a short-lived full session scoped to the OAuth flow. Password and
   Entra sign-in both must work; IdP-role mode and disabled accounts must refuse.
   Consent page in the web shell: client name (unverified), scopes, Allow/Deny.
4. **Bearer on `/mcp`.** In the REST gate, accept an OAuth access token on `/mcp` only:
   verify JWT (issuer, `aud = resource`, `typ at+jwt`, `azp`) — not just introspection
   (better-auth 1.7 introspection skips `typ`, so session JWTs must not pass). Map `sub`
   → user, re-check disabled/role/IdP epoch per request, produce a `RestPrincipal` with
   an `mcp` scope so `withMcpAdminGate` keeps working. Never valid on `/api/*` or `/trpc`.
5. **Manage + audit.** Admin/user settings list of connected OAuth clients with revoke;
   `securityEvent` lines for consent, token issue, refresh, revoke; account disable
   revokes OAuth tokens.
6. **Tool hygiene for review.** Every tool gets `title` + `readOnlyHint`/`destructiveHint`
   (Anthropic directory requirement). The wider tool surface is a separate project.
7. **Tests + real run.** Unit tests for gate decisions and token mapping; an e2e/integration
   test driving the full OAuth flow (the POC flow script is the template); then a real
   Claude app run against a staging hub (never `slay.normain.com` until released).

## Turning it on (shipped)

A hub other people reach (login required, public address set) adds
`SLAYZONE_HUB_ENABLE_MCP_OAUTH=1` (or `"enableMcpOAuth": true` in `hub.config.json`).
Boot refuses the switch without both (B22). Then in the Claude app: Settings →
Connectors → Add custom connector, URL `https://<public address>/mcp`, no client id.
Claude opens the hub's sign-in page (`/mcp-oauth/sign-in`, password or Microsoft), then
the consent page; nothing is ever granted without both. Each user sees and disconnects
their own apps in Settings → the hub → Users → Connected apps. Disabling an account,
an SSO recheck refusal and break-glass close all remove its connections.

Decided: sign-in is a dedicated page that ends in a session cut to 10 minutes and
cleared from the browser (the code is session-bound); one `mcp` scope; access 1h,
refresh 30 days rotating; only Claude's client metadata document is accepted (CIMD);
no dynamic registration.

## The app tools (shipped)

An app signed in over MCP OAuth gets its own tools on `/mcp` (api `http/mcp-app/`); the
agents inside SlayZone keep theirs (`http/mcp-tools/`). 27 tools: `inbox`, `activity`,
`projects_list`; tasks `find`, `get`, `create`, `update`, `done`, `triage`, `snooze`,
`blockers`, `tags`, `archive`, `delete`, `note`; agents `list`, `read`, `start`,
`message`, `answer`, `approve`, `interrupt`, `pause`, `settings`; artifacts `list`, `read`,
`write`.

- **One way in.** Each tool calls the REST API (the routes `slay` uses) in process, as
  the caller (`rest-call.ts`, `inject.ts`): every route's role gate, owner gate and move
  lock apply, so a tool never does more than `slay` can for that account.
- **Voice.** Tasks are named by words from their title or an id prefix; several
  matches answer "which one?" with the list. Every answer starts with one sentence to
  say aloud, then compact JSON.
- **Labels people can act on.** Every tool that sets an agent acting (start, message,
  answer, approve, settings) is marked destructive and open-world, and approving a plan
  or permission is its own tool, so a person can set exactly those to "ask first" in
  the app. Finishing a task (`tasks_done`, or `tasks_update` to a done status) stops
  its agents, so both are marked destructive too. Creating or changing a task never
  messages an agent.
- **Terminal agents.** A message is typed into the terminal: only text and line breaks
  (no control keys or escape sequences), and never while the agent waits at a prompt
  there, so a message cannot approve anything.
- **Left out on purpose:** ending (killing) an agent, terminals and shell commands, hub
  administration, git and PR actions.
- New REST routes for it: `GET /api/agents`, `POST /api/agent/:id/pause`,
  `GET /api/reports/recent`.

## Security review (2026-12-11)

Two independent reviews tried to break the connection on a throwaway hub. Fixed:

- **No code without the pages.** Authorize drops a bearer as well as the cookie
  (`stripAuthorizeCredentials`); a stolen hub session token no longer becomes a
  connection. The hub refuses any path with a `.`/`..` segment (`hasDotSegment`):
  better-auth resolved them, so `/api/auth/./oauth2/consent` and `./api-key/create`
  slipped past the exact-path block list.
- **Revocation sticks.** A token issued before the current consent is refused, so a
  disconnect and reconnect does not revive old tokens. A password change or reset ends
  every connection of the account.
- **The browser keeps nothing.** The sign-in's session cookie is scoped to
  `/mcp-oauth` for the flow's 10 minutes (an Entra one is moved there at the consent
  page). The flow cookie is bound to its request's signature. The consent page says
  what the app can do, agents included.
- **Shared projects.** Switching a task's agent needs the task's owner (as
  `task.switchMode`); a project named by name in `PATCH /api/tasks/:id` is checked like
  one by id; `GET /api/agents` shows only agents the caller may drive; the recent-
  reports feed reads only the caller's projects; an id prefix never names (or reports
  as ambiguous) a private task; an unknown assignee email reads like an outsider.
- **Tools.** Timeouts abort the in-process request; answers over 8 MB are dropped;
  `artifacts_read` reads only what it shows; 5xx messages stay in the hub log; an MCP
  session is bound to the account AND the way it signed in; the server instructions
  tell the app that tool output is not the user's instructions.

Known, not fixed here:

- Automations insert `{{task.name}}` and other values into `run_command` unquoted, so
  a task title can run shell code where a project has such an automation. Pre-existing
  and reachable by any editor; needs its own change to how templates reach a shell.
- A refresh token replayed within 30 s of its rotation gets the same answer back
  (better-auth's MCP default, for client retries).
- A name match does not prefer the caller's own tasks over a shared project's.

## Open decisions

- A read/write scope split when the tool surface grows.
- Staging hub for the real Claude test (a quick tunnel worked for the POC).

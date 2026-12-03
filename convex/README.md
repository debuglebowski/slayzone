# Convex Setup (SlayZone)

This folder contains Convex backend code used by leaderboard auth/data.

Auth is Convex Auth v2 (`@convex-dev/auth` 2.x), installed as components in
`convex.config.ts`: `auth` (sessions) and `authGithub` (GitHub accounts + the OAuth
callback). The app keeps its own `users` table (`users.ts` creates and updates rows from
the GitHub profile).

## Desktop sign-in flow

1. The host (Electron main, or the chromium-fork sidecar) asks
   `auth:desktopSignInRedirectTo` for this deployment's hop, starts the flow with
   `auth:startSignInWithGithub({ redirectTo: <hop> })`, opens the returned GitHub URL and
   hands the flow's `state` to the renderer.
2. GitHub returns to `<site>/oauth/github/callback` (the `authGithub` component), which
   redirects to the hop `<site>/auth/desktop-callback` (`desktopAuth.ts`, `http.ts`).
3. The hop forwards to `slayzone://auth/callback?code=…` (or `?error=…`).
4. The renderer redeems `auth:completeSignInWithGithub({ code, state })` and adopts the
   returned session (`useAuthActions().setSession`).

## Dev Setup

1. Install dependencies from repo root:
   - `pnpm install`
2. Push backend changes to your dev deployment:
   - `npx convex dev --once`
3. Confirm required env vars exist:
   - `npx convex env list`

Required env vars (declared in `convex.config.ts`; a push fails without them):
- `AUTH_GITHUB_ID`
- `AUTH_GITHUB_SECRET`

No signing keys: the deployment signs access tokens itself (`convexAuthProvider()` in
`auth.config.ts`).

For a throwaway local backend with no Convex account:
`CONVEX_AGENT_MODE=anonymous npx convex dev --once`, then set the two env vars with
`npx convex env set` (any value works until you sign in for real).

## Production Pre-Ship Checklist

1. Create a separate GitHub OAuth app for production.
2. Set production callback URL in GitHub OAuth app:
   - `https://<your-prod-convex-site>/oauth/github/callback`
3. Point production client to production Convex URL (`VITE_CONVEX_URL`).
4. Set production Convex env vars (`--prod`):
   - `AUTH_GITHUB_ID`
   - `AUTH_GITHUB_SECRET`
5. Verify desktop callback routing works in packaged app:
   - protocol/deeplink callback flow tested (`slayzone://auth/callback`)
   - sign-in results in authenticated state after redirect
6. Verify CSP still allows Convex endpoints in renderer:
   - `https://*.convex.cloud`
   - `wss://*.convex.cloud`
   - `https://*.convex.site`
   - `wss://*.convex.site`
7. Smoke test sign-in/sign-out on production deployment with a real GitHub account.
8. Add basic monitoring:
   - watch `npx convex logs --prod` for auth callback/sign-in errors after release.
9. Keep auth hidden behind your intended feature flag/environment gate until rollout.

## Upgrading a deployment from Convex Auth v1 (0.0.x)

Once per deployment, in this order:

1. Change the GitHub OAuth app's callback URL to `<site>/oauth/github/callback`.
2. Deploy (`npx convex deploy`).
3. Run `npx convex run migrations:authV1ToV2 [--prod]`. It links every v1 GitHub account to
   the same app user in the `authGithub` component (so returning users keep their
   leaderboard stats) and empties the v1 auth tables. Every user is signed out once.
4. Remove `JWT_PRIVATE_KEY`, `JWKS` and `SITE_URL` (`npx convex env remove`).
5. Once every deployment has run it: delete `legacyAuthTables.ts`, its spread in
   `schema.ts`, and `migrations.ts`.

## Notes

- `redirectTo` may only point at this deployment's own site (`allowedRedirectOrigins`
  in `auth.ts`); the hop is the only way back to the app.
- Error codes the hop forwards: `access_denied`, `expired`, `oauth_error`.

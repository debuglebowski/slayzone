# Sign-in on hub sockets

How the app and a hub that requires login (`SLAYZONE_HUB_REQUIRE_LOGIN=1`) handle a
`/trpc` socket whose credential does not (or no longer) stand for an account. A hub with
login off (the desktop app's own) is unchanged: no credential is checked.

## The hub

A socket is accepted whatever its credential; `hub.describe` answers it and says which
case it is (`auth`: `signed-in`, `none`, `refused`, `pending`). Every other call is
refused with `UNAUTHORIZED` and an `appCode`:

| Credential | `appCode` | The socket |
| --- | --- | --- |
| none presented | `AUTH_REQUIRED` | stays open |
| presented, stands for no account (unknown, expired, revoked, disabled, refused by the IdP, break-glass) | `SIGNED_OUT` | closed with **4401** `signed out` right after the first refused call, only if the client sent `authClose: '1'` in `connectionParams`; otherwise stays open |
| could not be checked now (store or IdP gate failed) | `AUTH_UNAVAILABLE` | re-checked after 30 s, doubling to 15 min: verifies → the hub sends tRPC's `reconnect` (the client moves to a new, signed-in socket without dropping calls); gone → as `SIGNED_OUT` |
| a signed-in socket whose session ends (revocation, IdP deadline) | `SESSION_ENDED` | closed with 4401 (unchanged) |

Each socket closing on such a hub is one `hub.trpc.socket.closed` security-log line:
code, reason, how long it was open, its credential's state.

## The app (from this release)

- Reads the hub's token on every (re)connect; main tells every window when a token
  changes. A changed token moves the hub's client to a new socket in place (no rebuild,
  open subscriptions resubscribe).
- Sends `authClose: '1'` and holds calls per hub instead of failing them: a 4401 close or
  a sign-in refusal puts the hub in `signed-out` (or `verifying` while the hub's check is
  pending). Held calls wait; `hub.describe` still goes out on every new socket. After
  sign-in they resume (a refused call is re-sent at most twice). Background pollers that
  must not wait (`terminal` session reconcile, cross-hub move list) pass
  `failWhileSignedOut` and fail at once.
- A banner across the app (and the hub's card in Settings → Hubs) shows the signed-out
  or verifying state; signed out offers Sign in.
- Open-tabs sync and pollers resubscribe on error or completion with backoff (1 s,
  doubling to 60 s, reset on start); hubs are followed by registry events, not a scan.
- Settings → Diagnostics → Hub connections lists the last 100 hub socket closes (hub,
  code and meaning, reason, how long it lived, who closed it). Each is also a
  `renderer.hub.socket.closed` diagnostics event.

## Older apps (0.47.0 and before)

They send no `authClose`, so the hub never closes their socket for a bad credential: no
close → no reconnect → no hot loop. They see what they saw before this change: gated
calls refused with `UNAUTHORIZED` (now carrying `SIGNED_OUT` / `AUTH_UNAVAILABLE`, which
they ignore) and the sign-in banner from `hub.describe`. A pending socket that later
verifies gets tRPC's `reconnect`, which their tRPC 11 client already handles.

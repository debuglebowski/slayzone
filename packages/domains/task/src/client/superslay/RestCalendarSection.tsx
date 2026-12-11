import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getClientHost, useHubHasFeature } from '@slayzone/transport/client'
import { Button, Checkbox, useStableCallback } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { Section } from './SuperSlaySettingsParts'

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

const randomString = (n: number): string => base64url(crypto.getRandomValues(new Uint8Array(n)))

/** PKCE (RFC 7636): the verifier stays here, Google gets its hash. */
async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomString(32)
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64url(new Uint8Array(hash)) }
}

const SIGN_IN_FAILED: Record<string, string> = {
  timeout: 'The sign-in took too long. Try again.',
  cancelled: 'Sign-in cancelled.',
  unsupported: 'Connect from the SlayZone desktop app.'
}

function syncedLabel(at: number | null): string {
  if (!at) return 'Not fetched yet'
  const min = Math.round((Date.now() - at) / 60_000)
  return min < 1 ? 'Fetched just now' : `Fetched ${min} min ago`
}

/**
 * Settings › Rest › Calendar: connect Google Calendar (read only) once; the hub keeps
 * its events fresh. Which calendars are read; disconnect. Not there on a hub older than
 * `rest.calendar` (`pnpm check:api-compat`).
 */
export function RestCalendarSection(): React.JSX.Element | null {
  return useHubHasFeature('rest-calendar') === true ? <CalendarSection /> : null
}

function CalendarSection(): React.JSX.Element {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const config = useQuery(trpc.rest.calendar.config.queryOptions())
  const status = useQuery(trpc.rest.calendar.status.queryOptions())
  const account = status.data ?? null
  const calendars = useQuery({
    ...trpc.rest.calendar.calendars.queryOptions(),
    enabled: !!account && account.status !== 'reconnect'
  })
  const refresh = (): void => {
    void queryClient.invalidateQueries(trpc.rest.calendar.pathFilter())
  }
  const connect = useMutation(trpc.rest.calendar.connect.mutationOptions({ onSettled: refresh }))
  const disconnect = useMutation(
    trpc.rest.calendar.disconnect.mutationOptions({ onSettled: refresh })
  )
  const select = useMutation(trpc.rest.calendar.select.mutationOptions({ onSettled: refresh }))
  const [signingIn, setSigningIn] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const signIn = useStableCallback((): void => {
    const c = config.data
    if (!c?.available || signingIn) return
    setProblem(null)
    setSigningIn(true)
    const run = async (): Promise<void> => {
      if (!crypto.subtle) {
        setProblem(SIGN_IN_FAILED.unsupported)
        return
      }
      const { verifier, challenge } = await pkce()
      const url = new URL(c.authorizeUrl)
      url.search = new URLSearchParams({
        client_id: c.clientId,
        response_type: 'code',
        scope: c.scope,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: randomString(16),
        access_type: 'offline',
        prompt: 'consent'
      }).toString()
      const r = await getClientHost().call('oauth.loopback', url.toString())
      if (r.status === 'ok')
        await connect.mutateAsync({ code: r.code, verifier, redirectUri: r.redirectUri })
      else setProblem(r.status === 'denied' ? `Google said: ${r.error}` : SIGN_IN_FAILED[r.status])
    }
    run()
      .catch((err: unknown) => setProblem(err instanceof Error ? err.message : String(err)))
      .finally(() => setSigningIn(false))
  })

  const toggle = (id: string, on: boolean): void => {
    const read = (calendars.data ?? []).filter((c) => (c.id === id ? on : c.read)).map((c) => c.id)
    if (read.length) select.mutate({ ids: read })
  }

  const summary = !config.data?.available ? 'Not set up' : account ? account.email : 'Not connected'

  return (
    <Section
      id="rest-calendar"
      title="Calendar"
      tip="Google Calendar, read only. Meetings hold breaks back, a break comes before one, and an event titled a break's calendar name is that break, planned. Your hub fetches the events every few minutes."
      summary={summary}
      defaultOpen={false}
    >
      <div className="space-y-2 py-1.5 text-sm" data-testid="rest-calendar">
        {config.data && !config.data.available && (
          <p className="text-xs text-muted-foreground">
            This hub has no Google client set up, so it cannot read calendars.
          </p>
        )}
        {config.data?.available && !account && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">Google Calendar</span>
            <Button
              size="sm"
              variant="outline"
              onClick={signIn}
              disabled={signingIn}
              data-testid="rest-calendar-connect"
            >
              {signingIn ? 'Waiting for the browser…' : 'Connect'}
            </Button>
          </div>
        )}
        {account && (
          <>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="truncate" data-testid="rest-calendar-email">
                  {account.email}
                </div>
                <div className="text-xs text-muted-foreground" data-testid="rest-calendar-status">
                  {account.status === 'ok'
                    ? syncedLabel(account.syncedAt)
                    : account.status === 'reconnect'
                      ? 'Google access ended: connect again.'
                      : `Could not fetch: ${account.error ?? 'unknown error'}`}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                {account.status === 'reconnect' && config.data?.available && (
                  <Button size="sm" variant="outline" onClick={signIn} disabled={signingIn}>
                    Reconnect
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => disconnect.mutate()}
                  disabled={disconnect.isPending}
                  data-testid="rest-calendar-disconnect"
                >
                  Disconnect
                </Button>
              </div>
            </div>
            {(calendars.data?.length ?? 0) > 1 && (
              <div className="space-y-1 pt-1">
                <div className="text-xs text-muted-foreground">Calendars read</div>
                {calendars.data?.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 py-0.5">
                    <Checkbox
                      checked={c.read}
                      onCheckedChange={(v) => toggle(c.id, v === true)}
                      disabled={
                        select.isPending ||
                        (c.read && calendars.data?.filter((x) => x.read).length === 1)
                      }
                      data-testid={`rest-calendar-pick-${c.id}`}
                    />
                    <span className="truncate">{c.name}</span>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
        {problem && (
          <p className="text-xs text-destructive" data-testid="rest-calendar-problem">
            {problem}
          </p>
        )}
      </div>
    </Section>
  )
}

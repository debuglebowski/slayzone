import { useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useHubHasFeature } from '@slayzone/transport/client'
import { GOOGLE_CLIENT_ID_RE } from '@slayzone/rest'
import { Button, Input } from '@slayzone/ui'
import { useTRPC } from '../trpc'

/**
 * Settings › Rest › Calendar: the Google app the hub signs users in with. Each company
 * registers SlayZone in its own Google Cloud (Internal: its Workspace accounts only, no
 * Google review) and pastes the client ID and secret here; the hub keeps the secret
 * encrypted. A hub's own environment app wins and is not shown as editable. Older hubs
 * (`rest-calendar-app` missing): only the line saying the hub has none.
 */
export function RestGoogleApp({ available }: { available: boolean }): React.JSX.Element | null {
  const has = useHubHasFeature('rest-calendar-app')
  if (has === undefined) return null
  if (has) return <GoogleApp />
  return available ? null : <NoApp />
}

function NoApp(): React.JSX.Element {
  return (
    <p className="text-xs text-muted-foreground">
      This hub has no Google app set up, so it cannot read calendars.
    </p>
  )
}

function GoogleApp(): React.JSX.Element | null {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const app = useQuery(trpc.rest.calendar.app.queryOptions())
  const [editing, setEditing] = useState(false)
  const refresh = (): void => {
    void queryClient.invalidateQueries(trpc.rest.calendar.pathFilter())
  }
  const clear = useMutation(trpc.rest.calendar.clearApp.mutationOptions({ onSettled: refresh }))
  const a = app.data
  if (!a || a.source === 'hub') return null

  if (!a.canEdit)
    return a.source ? null : (
      <p className="text-xs text-muted-foreground" data-testid="rest-google-app">
        Not set up: ask your hub's admin to add your company's Google app.
      </p>
    )

  if (a.source === 'settings' && !editing)
    return (
      <div className="flex items-center justify-between gap-4" data-testid="rest-google-app">
        <div className="min-w-0">
          <div className="text-muted-foreground">Google app</div>
          <div
            className="truncate text-xs text-muted-foreground"
            data-testid="rest-google-app-current"
          >
            {a.clientId}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setEditing(true)}
            data-testid="rest-google-app-change"
          >
            Change
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => clear.mutate()}
            disabled={clear.isPending}
            data-testid="rest-google-app-remove"
          >
            Remove
          </Button>
        </div>
      </div>
    )

  return (
    <AppForm
      onDone={() => {
        setEditing(false)
        refresh()
      }}
      onCancel={a.source ? () => setEditing(false) : undefined}
    />
  )
}

function AppForm({
  onDone,
  onCancel
}: {
  onDone: () => void
  onCancel?: () => void
}): React.JSX.Element {
  const trpc = useTRPC()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const save = useMutation(trpc.rest.calendar.setApp.mutationOptions({ onSuccess: onDone }))
  const valid = GOOGLE_CLIENT_ID_RE.test(clientId.trim()) && clientSecret.trim().length > 0

  return (
    <form
      className="space-y-2"
      data-testid="rest-google-app"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) save.mutate({ clientId: clientId.trim(), clientSecret: clientSecret.trim() })
      }}
    >
      <p className="text-xs text-muted-foreground">
        Your company's Google app: register SlayZone in your Google Cloud (Google Auth Platform,
        audience Internal, client type Desktop app) and paste its client ID and secret. Everyone on
        this hub then connects with it.
      </p>
      <Input
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        placeholder="Client ID (…apps.googleusercontent.com)"
        autoComplete="off"
        spellCheck={false}
        data-testid="rest-google-app-id"
      />
      <Input
        type="password"
        value={clientSecret}
        onChange={(e) => setClientSecret(e.target.value)}
        placeholder="Client secret"
        autoComplete="off"
        data-testid="rest-google-app-secret"
      />
      {save.error && <p className="text-xs text-destructive">{save.error.message}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={!valid || save.isPending}
          data-testid="rest-google-app-save"
        >
          Save
        </Button>
      </div>
    </form>
  )
}

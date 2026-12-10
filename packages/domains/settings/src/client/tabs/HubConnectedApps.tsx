import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { hubHasFeature } from '@slayzone/transport/client'
import { Button } from '@slayzone/ui'
import { useTRPC, useTRPCClient } from '../trpc'

const dateOf = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/**
 * Connected apps: the AI apps (the Claude app) your account on this hub let in over
 * MCP OAuth, each with Disconnect. Shown only by a hub that offers AI-app connectors
 * (`mcp-connections` + the provider on); everyone sees only their own.
 */
export function HubConnectedApps() {
  const trpc = useTRPC(),
    client = useTRPCClient(),
    queryClient = useQueryClient()
  const supported = useQuery({
    queryKey: ['hub-feature', 'mcp-connections'],
    queryFn: () => hubHasFeature(client, 'mcp-connections')
  })
  const list = useQuery(
    trpc.hub.connections.list.queryOptions(undefined, { enabled: supported.data === true })
  )
  const revoke = useMutation(
    trpc.hub.connections.revoke.mutationOptions({
      onSettled: () => queryClient.invalidateQueries(trpc.hub.connections.list.queryFilter())
    })
  )
  if (!list.data?.available) return null
  const connections = list.data.connections
  return (
    <section className="space-y-2" aria-label="Connected apps" data-testid="hub-connected-apps">
      <div>
        <h3 className="text-sm font-medium">Connected apps</h3>
        <p className="text-xs text-muted-foreground">
          AI apps you let into this hub with your account, such as the Claude app.
        </p>
      </div>
      {connections.length === 0 ? (
        <p className="rounded-lg border px-4 py-3 text-sm text-muted-foreground">
          No apps connected.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {connections.map((c) => (
            <li key={c.clientId} className="flex items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{c.clientName ?? c.clientId}</div>
                <div className="text-xs text-muted-foreground">
                  Connected {dateOf(c.connectedAt)}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate({ clientId: c.clientId })}
              >
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}
      {revoke.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not disconnect. Try again.
        </p>
      )}
    </section>
  )
}

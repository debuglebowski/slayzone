import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { useHubFeature } from '../useHubFeature'
import { PrStateIcon } from '../pr-state-icon'
import { PrViewPanel, type PrViewProps } from './PrViewPanel'

/**
 * A task's or project's pull request. The panel's reads and actions are the hub's
 * 'pr-detail' procedures: on an older hub, which lacks them, none is called; the PR
 * this app already knows is shown with a way to GitHub and a note to update the hub.
 */
export function PrView(props: PrViewProps) {
  const hasDetail = useHubFeature('pr-detail')
  if (hasDetail === true) return <PrViewPanel {...props} />
  if (hasDetail === undefined) {
    return (
      <div data-testid="pr-view" className="flex h-full items-center justify-center bg-surface-1">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    )
  }
  return <PrViewOnOlderHub {...props} />
}

function PrViewOnOlderHub({ pr, onUnlink, onLinkOther }: PrViewProps) {
  const trpc = useTRPC()
  const openExternal = useMutation(trpc.app.shell.openExternal.mutationOptions())
  return (
    <div data-testid="pr-view" className="flex h-full items-center justify-center bg-surface-1 p-6">
      <div className="max-w-sm space-y-3 text-center">
        <div className="flex items-center justify-center gap-2 text-sm text-foreground">
          <PrStateIcon state={pr.state} isDraft={pr.isDraft} />
          <span className="truncate">
            {pr.title} <span className="text-muted-foreground">#{pr.number}</span>
          </span>
        </div>
        <p
          data-testid="pr-view-hub-update"
          className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
        >
          <AlertTriangle className="h-3.5 w-3.5 text-warning" />
          Update the hub to see this pull request here.
        </p>
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => openExternal.mutate({ url: pr.url })}>
            <ExternalLink className="h-3.5 w-3.5" />
            Open on GitHub
          </Button>
          {onUnlink && (
            <Button variant="ghost" size="sm" onClick={onUnlink}>
              Unlink PR
            </Button>
          )}
          {onLinkOther && (
            <Button variant="ghost" size="sm" onClick={onLinkOther}>
              Link a different PR
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

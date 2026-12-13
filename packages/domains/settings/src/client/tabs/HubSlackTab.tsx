import { type ReactNode, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SLACK_APP_MANIFEST, type SlackConnectionState } from '@slayzone/slack'
import { useHubHasFeature } from '@slayzone/transport/client'
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusDot,
  type StatusTone,
  toast
} from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { SettingsTabIntro } from './SettingsTabIntro'

const NO_PROJECT = '__none__'

/**
 * A hub's Slack tab: the hub's own Slack app (`@slayzone/slack`). Mounted inside that
 * hub's `HubScope`. Admins set it up; anyone else sees why not. An older hub has no
 * `slack.*`: the tab says to update it.
 */
export function HubSlackTab() {
  const trpc = useTRPC()
  const supported = useHubHasFeature('slack-app')
  const access = useQuery(
    trpc.hub.users.access.queryOptions(undefined, { enabled: supported === true })
  )
  const intro = (
    <SettingsTabIntro
      title="Slack"
      description="People in your Slack workspace add tasks with /slay, a message's shortcut or a DM to @SlayZone, and start agents with /slay run. They act as their hub account: the one with their Slack email."
    />
  )
  let body: ReactNode
  if (supported === undefined || (supported && access.isPending))
    body = <Skeleton className="h-40 w-full" />
  else if (!supported)
    body = (
      <Note testId="hub-slack-unsupported">
        This hub's version has no Slack app. Update the hub.
      </Note>
    )
  else if (access.isError)
    body = (
      <div role="alert" className="text-sm text-destructive">
        Could not check your access to this hub.
        <Button variant="ghost" size="sm" onClick={() => void access.refetch()}>
          Retry
        </Button>
      </div>
    )
  else if (access.data?.canManage !== true)
    body = (
      <Note testId="hub-slack-not-admin">Only an admin of this hub can set up its Slack app.</Note>
    )
  else body = <SlackAdmin />
  return (
    <div className="space-y-6" data-testid="hub-slack-tab">
      {intro}
      {body}
    </div>
  )
}

function SlackAdmin() {
  const trpc = useTRPC(),
    queryClient = useQueryClient()
  const status = useQuery(
    trpc.slack.status.queryOptions(undefined, {
      // Until it connects, look again: the socket comes up a moment after the tokens.
      refetchInterval: (q) => (q.state.data?.state.kind === 'connected' ? 30_000 : 3_000)
    })
  )
  const refresh = () => queryClient.invalidateQueries(trpc.slack.status.queryFilter())
  if (status.isPending) return <Skeleton className="h-40 w-full" />
  if (status.isError)
    return (
      <div role="alert" className="text-sm text-destructive">
        Could not load the Slack app's state.
        <Button variant="ghost" size="sm" onClick={() => void status.refetch()}>
          Retry
        </Button>
      </div>
    )
  const { state, mainProjectId } = status.data
  return (
    <div className="space-y-8">
      <ConnectionSection state={state} onChanged={refresh} />
      {state.kind !== 'unconfigured' && (
        <>
          <MainProjectSection mainProjectId={mainProjectId} onChanged={refresh} />
          <ChannelsSection />
        </>
      )}
    </div>
  )
}

function ConnectionSection({
  state,
  onChanged
}: {
  state: SlackConnectionState
  onChanged: () => void
}) {
  const trpc = useTRPC()
  const [editing, setEditing] = useState(false)
  const clear = useMutation(trpc.slack.clearTokens.mutationOptions({ onSuccess: onChanged }))
  const showForm = state.kind === 'unconfigured' || editing
  return (
    <section className="space-y-3" aria-label="Connection" data-testid="hub-slack-connection">
      <h3 className="text-sm font-medium">Connection</h3>
      {state.kind !== 'unconfigured' && (
        <div className="flex items-center gap-3 rounded-lg border px-4 py-3">
          <StatusDot tone={toneOf(state)} />
          <div className="min-w-0 flex-1 text-sm" data-testid="hub-slack-state">
            {describe(state)}
          </div>
          {!editing && (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Replace tokens
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={clear.isPending}
            onClick={() => {
              if (window.confirm('Disconnect the Slack app? Its tokens are deleted from this hub.'))
                clear.mutate()
            }}
          >
            Disconnect
          </Button>
        </div>
      )}
      {state.kind === 'unconfigured' && <SetupSteps />}
      {showForm && (
        <TokensForm
          onSaved={() => {
            setEditing(false)
            onChanged()
          }}
          onCancel={state.kind === 'unconfigured' ? undefined : () => setEditing(false)}
        />
      )}
    </section>
  )
}

function SetupSteps() {
  const copy = () =>
    void navigator.clipboard.writeText(SLACK_APP_MANIFEST).then(
      () => toast('Manifest copied'),
      () => toast.error('Could not copy the manifest')
    )
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
      <li>
        At api.slack.com/apps: Create New App → From a manifest, pick your workspace, and paste this
        manifest.{' '}
        <Button variant="outline" size="sm" onClick={copy} data-testid="hub-slack-copy-manifest">
          Copy manifest
        </Button>
      </li>
      <li>
        Basic Information → App-Level Tokens → Generate, with the scope connections:write. That is
        the app-level token (xapp-…).
      </li>
      <li>
        Install App → Install to Workspace. The Bot User OAuth Token is the bot token (xoxb-…).
      </li>
      <li>Paste both below. The hub checks them with Slack before it keeps them.</li>
    </ol>
  )
}

function TokensForm({ onSaved, onCancel }: { onSaved: () => void; onCancel?: () => void }) {
  const trpc = useTRPC()
  const [botToken, setBotToken] = useState('')
  const [appToken, setAppToken] = useState('')
  const save = useMutation(
    trpc.slack.setTokens.mutationOptions({
      onSuccess: () => {
        setBotToken('')
        setAppToken('')
        onSaved()
      }
    })
  )
  return (
    <form
      className="max-w-md space-y-3"
      data-testid="hub-slack-tokens"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate({ botToken, appToken })
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="slack-bot-token">Bot token</Label>
        <Input
          id="slack-bot-token"
          type="password"
          autoComplete="off"
          placeholder="xoxb-…"
          value={botToken}
          onChange={(e) => setBotToken(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="slack-app-token">App-level token</Label>
        <Input
          id="slack-app-token"
          type="password"
          autoComplete="off"
          placeholder="xapp-…"
          value={appToken}
          onChange={(e) => setAppToken(e.target.value)}
        />
      </div>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={save.isPending || !botToken.trim() || !appToken.trim()}
        >
          {save.isPending ? 'Checking…' : 'Save'}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

function MainProjectSection({
  mainProjectId,
  onChanged
}: {
  mainProjectId: string | null
  onChanged: () => void
}) {
  const trpc = useTRPC()
  const projects = useQuery(trpc.projects.list.queryOptions())
  const set = useMutation(trpc.slack.setMainProject.mutationOptions({ onSuccess: onChanged }))
  return (
    <section className="space-y-2" aria-label="Main project">
      <div>
        <h3 className="text-sm font-medium">Main project</h3>
        <p className="text-xs text-muted-foreground">
          Where tasks go when the command names no project (-p) and the channel is not linked to
          one.
        </p>
      </div>
      <Select
        value={mainProjectId ?? NO_PROJECT}
        disabled={set.isPending || !projects.data}
        onValueChange={(v) => set.mutate({ projectId: v === NO_PROJECT ? null : v })}
      >
        <SelectTrigger className="w-full max-w-sm" data-testid="hub-slack-main-project">
          <SelectValue placeholder="Select project" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_PROJECT}>None: a command must name a project</SelectItem>
          {projects.data?.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {set.isError && (
        <p role="alert" className="text-sm text-destructive">
          {set.error.message}
        </p>
      )}
    </section>
  )
}

function ChannelsSection() {
  const trpc = useTRPC(),
    queryClient = useQueryClient()
  const links = useQuery(trpc.slack.channelLinks.queryOptions())
  const unlink = useMutation(
    trpc.slack.unlinkChannel.mutationOptions({
      onSettled: () => queryClient.invalidateQueries(trpc.slack.channelLinks.queryFilter())
    })
  )
  return (
    <section className="space-y-2" aria-label="Linked channels" data-testid="hub-slack-channels">
      <div>
        <h3 className="text-sm font-medium">Linked channels</h3>
        <p className="text-xs text-muted-foreground">
          A linked channel's tasks go to its project. Link one with /slay link &lt;project&gt; in
          that channel.
        </p>
      </div>
      {links.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load the linked channels.
        </p>
      ) : !links.data ? (
        <Skeleton className="h-16 w-full" />
      ) : links.data.length === 0 ? (
        <Note>No channel linked.</Note>
      ) : (
        <ul className="divide-y rounded-lg border">
          {links.data.map((l) => (
            <li key={l.channelId} className="flex items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">#{l.channelName ?? l.channelId}</div>
                <div className="truncate text-xs text-muted-foreground">
                  → {l.projectName ?? 'a deleted project'}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={unlink.isPending}
                onClick={() => unlink.mutate({ channelId: l.channelId })}
              >
                Unlink
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Note({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p className="rounded-lg border px-4 py-3 text-sm text-muted-foreground" data-testid={testId}>
      {children}
    </p>
  )
}

function toneOf(state: SlackConnectionState): StatusTone {
  if (state.kind === 'connected') return 'ok'
  if (state.kind === 'unavailable' || (state.kind === 'connecting' && state.lastError)) return 'bad'
  return 'idle'
}

function describe(state: SlackConnectionState): string {
  switch (state.kind) {
    case 'unconfigured':
      return 'Not set up.'
    case 'unavailable':
      return state.reason
    case 'connecting':
      return state.lastError ? `Connecting to Slack… (${state.lastError})` : 'Connecting to Slack…'
    case 'connected':
      return state.team
        ? `Connected to ${state.team.replace(/^https:\/\/|\/$/g, '')}`
        : 'Connected to Slack'
  }
}

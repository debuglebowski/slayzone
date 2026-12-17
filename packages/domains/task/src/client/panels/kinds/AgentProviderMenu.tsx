import { formatDateTime } from '@slayzone/date-format'
import { createElement, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  History,
  Plus,
  SlidersHorizontal,
  Star,
  Terminal as TerminalIcon,
  X
} from 'lucide-react'
import { useHubHasFeature, useSubscription } from '@slayzone/transport/client'
import {
  mainAgentTabId,
  terminalGroupIdsOf,
  terminalTabIdOf,
  type PanelInstance
} from '@slayzone/task-contracts'
import { DEFAULT_AGENTS, isChatSupported, type AgentId } from '@slayzone/terminal-contracts'
import { getModeLabel, getVisibleModes, groupAgents } from '@slayzone/terminal'
import { MODE_ICONS, useTerminalGroupMode } from '@slayzone/task-terminals'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  cn
} from '@slayzone/ui'
import { useTRPC } from '../../trpc'
import { useTaskPageContext } from '../TaskPageContext'

export function useAgentPanelProvider(instance: PanelInstance): AgentId | null {
  const { task, agent } = useTaskPageContext()
  const tabId = terminalTabIdOf(instance)
  const primary = tabId ? tabId === mainAgentTabId(task) : instance.id === 'terminal'
  const firstGroup = primary || tabId ? null : (terminalGroupIdsOf(instance)[0] ?? null)
  const groupMode = useTerminalGroupMode(task.id, firstGroup)
  const row = agent.terminalRows?.find((tab) => tab.id === tabId)
  return primary ? task.agent_id : ((row?.mode as AgentId | undefined) ?? groupMode)
}

type SessionPreview = {
  conversationId: string
  firstPrompt: string | null
  mode: string
  messageCount: number | null
}

const titleOf = (session: SessionPreview): string =>
  session.firstPrompt?.trim().split('\n')[0] || 'Conversation'

function SavedConversation({
  tabId,
  session
}: {
  tabId: string
  session: SessionPreview
}): React.JSX.Element {
  const trpc = useTRPC()
  const { data } = useQuery(
    trpc.chat.conversationPreview.queryOptions(
      {
        tabId,
        mode: session.mode,
        conversationId: session.conversationId
      },
      { enabled: isChatSupported(session.mode), retry: false }
    )
  )
  if (!data?.messages.length) {
    return (
      <div className="space-y-2">
        {session.firstPrompt && (
          <p className="max-h-48 overflow-auto whitespace-pre-wrap text-sm">
            {session.firstPrompt}
          </p>
        )}
        {session.messageCount != null && session.messageCount > 0 && (
          <p className="text-xs text-muted-foreground">{session.messageCount} messages</p>
        )}
      </div>
    )
  }
  return (
    <div className="max-h-[50vh] overflow-auto space-y-3 pr-2">
      {data.truncated && <p className="text-xs text-muted-foreground">Showing an excerpt</p>}
      {data.messages.map((message, index) => (
        <div
          key={index}
          className={cn('rounded-md px-3 py-2 text-sm', message.role === 'user' && 'bg-muted')}
        >
          <div className="mb-1 text-xs text-muted-foreground">
            {message.role === 'user' ? 'You' : 'Agent'}
          </div>
          <p className="whitespace-pre-wrap break-words">{message.text}</p>
        </div>
      ))}
    </div>
  )
}

function ConversationHistory({
  taskId,
  tabId,
  onPick
}: {
  taskId: string
  tabId: string
  onPick: (session: SessionPreview) => void
}): React.JSX.Element {
  const trpc = useTRPC()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const options = trpc.agentSessions.forTab.queryOptions({ taskId, tabId }, { enabled: open })
  const history = useQuery(options)
  useSubscription(
    trpc.agentSessions.onChanged.subscriptionOptions(undefined, {
      enabled: open,
      onData: (id) => {
        if (id === taskId) void client.invalidateQueries({ queryKey: options.queryKey })
      }
    })
  )
  return (
    <DropdownMenuSub open={open} onOpenChange={setOpen}>
      <DropdownMenuSubTrigger>
        <History />
        Conversation history
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-h-72 w-64 overflow-y-auto">
          {history.data?.length ? (
            history.data.map((session) => (
              <DropdownMenuItem key={session.conversationId} onSelect={() => onPick(session)}>
                <History />
                <span className="min-w-0">
                  <span className="block truncate">{titleOf(session)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {DEFAULT_AGENTS.find((mode) => mode.id === session.mode)?.label ?? session.mode}
                    {' · '}
                    {formatDateTime(session.lastActiveAt, { seconds: false })}
                  </span>
                </span>
              </DropdownMenuItem>
            ))
          ) : (
            <DropdownMenuLabel className="text-muted-foreground font-normal">
              {history.isError
                ? 'Conversation history unavailable'
                : history.isPending
                  ? 'Loading…'
                  : 'No previous conversations'}
            </DropdownMenuLabel>
          )}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  )
}

/** Per-tab commands. Provider choices and history open beside this menu. */
export function AgentProviderMenu({
  instance,
  variant
}: {
  instance: PanelInstance
  variant: 'tab' | 'header'
}): React.JSX.Element | null {
  const { task, canEdit, agent } = useTaskPageContext()
  const { modes, setPanelProvider, setPanelMain, closePanelTab } = agent
  const isAgent = instance.kind === 'agent'
  const current = useAgentPanelProvider(instance)
  const tabId =
    terminalTabIdOf(instance) ?? (instance.id === 'terminal' ? mainAgentTabId(task) : undefined)
  const main = tabId === mainAgentTabId(task)
  const supportsSharedActions = useHubHasFeature('shared-agent-tabs') === true
  const [preview, setPreview] = useState<SessionPreview | null>(null)
  if (!canEdit) return main && variant === 'tab' ? <MainAgentStar /> : null
  const currentDef = modes.find((mode) => mode.id === current)
  const label =
    instance.name ??
    (currentDef ? getModeLabel(currentDef) : (current ?? (isAgent ? 'Agent' : 'Terminal')))
  const { builtin, custom } = groupAgents(getVisibleModes(modes, current))
  const renderItem = (mode: (typeof builtin)[number]): React.JSX.Element => {
    const Icon = MODE_ICONS[mode.id as AgentId] ?? TerminalIcon
    return (
      <DropdownMenuRadioItem
        key={mode.id}
        value={mode.id}
        data-testid={`agent-provider-option-${mode.id}`}
      >
        <span className="flex items-center gap-2">
          <Icon className="size-3.5" />
          {getModeLabel(mode)}
        </span>
      </DropdownMenuRadioItem>
    )
  }
  return (
    <>
      {main && variant === 'tab' && <MainAgentStar />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${label} actions`}
            title={`${label} actions`}
            data-testid="agent-provider-menu"
            data-provider={current ?? ''}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            className={cn(
              'shrink-0 flex items-center rounded-sm text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring',
              variant === 'tab' ? 'size-4 justify-center' : 'h-7 gap-1.5 px-2 text-xs'
            )}
          >
            {variant === 'header' && (
              <>
                {createElement((current && MODE_ICONS[current]) || TerminalIcon, {
                  className: 'size-3.5'
                })}
                <span className="truncate max-w-32">{label}</span>
              </>
            )}
            <ChevronDown className="size-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="min-w-52"
          data-testid="agent-provider-menu-content"
        >
          {isAgent && (
            <>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <SlidersHorizontal />
                  Provider
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="min-w-44">
                    <DropdownMenuRadioGroup
                      value={current ?? ''}
                      onValueChange={(value) => {
                        if (value !== current && modes.some((mode) => mode.id === value)) {
                          void setPanelProvider(instance.id, value as AgentId)
                        }
                      }}
                    >
                      {builtin.map(renderItem)}
                      {custom.length > 0 && builtin.length > 0 && <DropdownMenuSeparator />}
                      {custom.map(renderItem)}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              {main && (
                <DropdownMenuItem onSelect={() => agent.setFlagsPopoverOpen(true)}>
                  <SlidersHorizontal />
                  Edit flags
                </DropdownMenuItem>
              )}
              {tabId && agent.runsAgentsHere && !main && supportsSharedActions && (
                <DropdownMenuItem onSelect={() => void setPanelMain(tabId)}>
                  <Star />
                  Set as main agent
                </DropdownMenuItem>
              )}
              {tabId && current && supportsSharedActions && (
                <>
                  <DropdownMenuSeparator />
                  <ConversationHistory taskId={task.id} tabId={tabId} onPick={setPreview} />
                  <DropdownMenuItem
                    onSelect={() => void agent.resetPanelConversation(tabId, current)}
                  >
                    <Plus />
                    New conversation
                  </DropdownMenuItem>
                </>
              )}
            </>
          )}
          <DropdownMenuItem onSelect={() => closePanelTab(instance.id)}>
            <X />
            Close tab
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isAgent && tabId && current && preview && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPreview(null)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="truncate">{titleOf(preview)}</DialogTitle>
              <DialogDescription>Saved conversation</DialogDescription>
            </DialogHeader>
            <SavedConversation tabId={tabId} session={preview} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setPreview(null)}>
                Back to current
              </Button>
              <Button
                onClick={() => {
                  setPreview(null)
                  void agent.resumePanelConversation(
                    tabId,
                    current,
                    preview.conversationId,
                    preview.mode
                  )
                }}
              >
                {preview.mode === current
                  ? 'Resume'
                  : `Resume with ${DEFAULT_AGENTS.find((mode) => mode.id === preview.mode)?.label ?? preview.mode}`}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

function MainAgentStar(): React.JSX.Element {
  return (
    <Star className="size-3 shrink-0 fill-current text-agent-foreground" aria-label="Main agent" />
  )
}

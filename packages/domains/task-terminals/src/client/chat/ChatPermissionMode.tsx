import { useRef, useState } from 'react'
import {
  AgentModePill,
  agentModeLabel,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  useStableCallback,
  type AgentMode,
  type AutoModeCapability
} from '@slayzone/ui'
import {
  chatBaseMode,
  chatCapabilitiesForMode,
  chatModesForMode
} from '@slayzone/terminal-contracts'
import type { ChatPrompt } from '@slayzone/terminal/client'
import { ToolPreview } from './prompts/PermissionPrompt'
import { usePendingPrompt } from './prompts/usePendingPrompt'
import type { useChatMode } from './useChatMode'

// Only offer the same one-time Yes as the visible tool card. Plans, questions,
// policy and safety checks keep their dedicated decision.
function canApproveOnSwitch({ request }: ChatPrompt): boolean {
  return (
    ['Bash', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'WebFetch'].includes(request.toolName) &&
    !request.requiresUserInteraction &&
    !request.serverPolicyAskOnly &&
    !request.defaultToNo &&
    request.autoDenyAt === undefined &&
    request.decisionReasonType !== 'safetyCheck' &&
    request.decisionReasonType !== 'subcommandResults'
  )
}

type ModeChoice = { mode: AgentMode; requestId?: string }

export function ChatPermissionMode({
  mode,
  chatMode,
  inFlight,
  disabled = false,
  onChange,
  autoCapability,
  defaultMode,
  onSetDefault
}: {
  mode: string
  chatMode: AgentMode
  inFlight: boolean
  /** Locked from outside (a question waits for its answer). */
  disabled?: boolean
  onChange: ReturnType<typeof useChatMode>['handleModeChange']
  autoCapability: AutoModeCapability
  /** The provider's default mode (`useChatDefaults`); undefined until loaded. */
  defaultMode?: AgentMode
  onSetDefault?: (mode: AgentMode) => void
}) {
  const { current, submitting, answer } = usePendingPrompt()
  const [requested, setRequested] = useState<ModeChoice | null>(null)
  // Pin the dialog to the request the user saw, including across the mode IPC.
  const approval = current && !submitting && canApproveOnSwitch(current) ? current : null
  const approve = useStableCallback(async (requestId: string) => {
    if (approval?.requestId === requestId) await answer('yes', { behavior: 'allow' })
  })
  const [applying, setApplying] = useState(false)
  const applyingRef = useRef(false)
  const apply = (next: AgentMode, action?: 'stop' | 'approve') => {
    if (applyingRef.current) return
    applyingRef.current = true
    setApplying(true)
    const change = action === 'stop' ? onChange(next, { stopAndResume: true }) : onChange(next)
    void change
      .then(async () => {
        if (action === 'approve' && requested?.requestId) await approve(requested.requestId)
        setRequested(null)
      })
      .catch(() => {
        // useChatMode reports the failure; keep the choice available for retry.
      })
      .finally(() => {
        applyingRef.current = false
        setApplying(false)
      })
  }
  return (
    <>
      <AgentModePill
        mode={chatMode}
        modes={chatModesForMode(mode)}
        onChange={(next) => {
          if (next === chatMode) return
          if (mode === 'codex-chat' && inFlight) setRequested({ mode: next })
          else if (mode === 'claude-chat' && next === 'bypass' && approval)
            setRequested({ mode: next, requestId: approval.requestId })
          else apply(next)
        }}
        disabled={
          disabled ||
          applying ||
          (inFlight && mode !== 'codex-chat' && !chatCapabilitiesForMode(mode).liveSettingsMidTurn)
        }
        compact
        variant="text"
        autoCapability={chatBaseMode(mode) === 'claude-chat' ? autoCapability : undefined}
        defaultMode={defaultMode}
        onSetDefault={onSetDefault}
      />
      <AlertDialog
        open={
          requested !== null &&
          (!requested.requestId || requested.requestId === approval?.requestId)
        }
        onOpenChange={(open) => {
          if (!open && !applying) setRequested(null)
        }}
      >
        <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Change permissions to {requested && agentModeLabel(requested.mode)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {requested?.requestId
                ? 'Claude still needs an answer for this tool call. You can approve it once or leave it pending.'
                : 'Apply on the next turn and let Codex finish its current work, or stop the current turn and continue the conversation with the new permissions.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {approval && requested?.requestId === approval.requestId && (
            <div className="min-w-0 space-y-2 text-sm">
              <div className="break-all font-medium">
                {approval.request.displayName ?? approval.toolName}
                {approval.request.agentId && ' · Subagent'}
              </div>
              <ToolPreview prompt={approval} showPath />
              {approval.request.decisionReason && <p>{approval.request.decisionReason}</p>}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={applying}>Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              disabled={applying}
              onClick={() => requested && apply(requested.mode)}
            >
              {requested?.requestId ? 'Switch only' : 'Apply next turn'}
            </Button>
            <Button
              disabled={applying}
              onClick={() =>
                requested && apply(requested.mode, requested.requestId ? 'approve' : 'stop')
              }
            >
              {applying
                ? 'Applying…'
                : requested?.requestId
                  ? 'Switch and approve'
                  : 'Stop and resume'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

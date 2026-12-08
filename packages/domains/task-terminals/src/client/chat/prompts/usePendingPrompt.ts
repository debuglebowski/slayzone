import { toast } from '@slayzone/ui'
import { dockPrompts, type ChatPrompt } from '@slayzone/terminal/client'
import type { PermissionDecision } from '@slayzone/terminal-contracts'
import { useChatProvider, useChatView } from '../ChatViewContext'
import type { PromptAnswer } from './PermissionPrompt'

export interface PendingPrompt {
  /** Every prompt still waiting, oldest first. */
  pending: ChatPrompt[]
  /** The one answered now (the oldest); null when nothing waits. */
  current: ChatPrompt | null
  /** Its answer is on the way. */
  submitting: boolean
  /** Answer `current`; a refusal or failure is toasted, false then. */
  answer: PromptAnswer
}

/** AskUserQuestion is answered in the composer; every other prompt in the dock. */
export function isComposerQuestion(prompt: ChatPrompt | null): boolean {
  return prompt?.toolName === 'AskUserQuestion'
}

/**
 * The agent's pending prompts, when this provider answers them with cards.
 * One is answered at a time, the oldest — where the TUI shows its dialog.
 */
export function usePendingPrompt(): PendingPrompt {
  const { promptCards, prompts, submittingPrompts, respondPermission } = useChatView()
  const provider = useChatProvider()
  const pending = dockPrompts(promptCards, prompts)
  const current = pending[0] ?? null
  const submitting = current ? (submittingPrompts?.has(current.requestId) ?? false) : false
  const answer = (optionId: string, decision: PermissionDecision): Promise<boolean> => {
    if (!respondPermission || !current) return Promise.resolve(false)
    return respondPermission({ requestId: current.requestId, decision, optionId }).then(
      (ok) => {
        if (!ok)
          toast(`This request is no longer active — ${provider.agent} stopped waiting for it.`)
        return ok
      },
      (err: unknown) => {
        toast(`Could not send the answer: ${err instanceof Error ? err.message : String(err)}`)
        return false
      }
    )
  }
  return { pending, current, submitting, answer }
}

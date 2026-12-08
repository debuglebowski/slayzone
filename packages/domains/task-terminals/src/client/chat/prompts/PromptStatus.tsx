import type { ReactNode } from 'react'
import {
  selectPromptForTool,
  type ChatPrompt,
  type ToolInvocation
} from '@slayzone/terminal/client'
import { useChatProvider, useChatView } from '../ChatViewContext'
import { buildPermissionView } from './prompt-options'

/** The prompt raised for a tool call, when this provider answers prompts with cards. */
export function usePromptFor(toolUseId: string): ChatPrompt | null {
  const { promptCards, prompts } = useChatView()
  if (!promptCards || !prompts) return null
  return selectPromptForTool({ prompts }, toolUseId)
}

const FEEDBACK_MARKER = 'To tell you how to proceed, the user said:\n'

/** The text a user typed with a rejection ("Tab to amend", "Tell Claude what to change"). */
export function feedbackOf(prompt: ChatPrompt): string | null {
  const d = prompt.decision
  if (!d || d.behavior !== 'deny') return null
  const at = d.message.indexOf(FEEDBACK_MARKER)
  return at === -1 ? null : d.message.slice(at + FEEDBACK_MARKER.length)
}

export const EXPIRED_TEXT = 'Expired'

/** Answers an AskUserQuestion got: from the recorded decision, else the tool result. */
export function answersOf(
  prompt: ChatPrompt | null,
  invocation: ToolInvocation
): Record<string, string> | null {
  const fromDecision =
    prompt?.decision?.behavior === 'allow'
      ? (prompt.decision.updatedInput as { answers?: unknown } | undefined)?.answers
      : undefined
  const fromResult = (invocation.result?.structured as { answers?: unknown } | null | undefined)
    ?.answers
  const answers = fromDecision ?? fromResult
  return answers && typeof answers === 'object' ? (answers as Record<string, string>) : null
}

/** Notes the user wrote on a preview, per question (`annotations` of the answer). */
export function notesOf(prompt: ChatPrompt | null): Record<string, string> {
  const raw =
    prompt?.decision?.behavior === 'allow'
      ? (prompt.decision.updatedInput as { annotations?: unknown } | undefined)?.annotations
      : undefined
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [q, a] of Object.entries(raw as Record<string, unknown>)) {
    const notes = (a as { notes?: unknown } | null)?.notes
    if (typeof notes === 'string' && notes) out[q] = notes
  }
  return out
}

/** What became of an AskUserQuestion, for its timeline card. */
export type QuestionOutcome =
  | { kind: 'waiting' }
  | { kind: 'answered'; answers: Record<string, string> }
  | { kind: 'skipped' }
  | { kind: 'discussed' }
  | { kind: 'expired' }
  | { kind: 'none' }

export function questionOutcome(
  prompt: ChatPrompt | null,
  invocation: ToolInvocation
): QuestionOutcome {
  if (prompt?.status === 'pending') return { kind: 'waiting' }
  if (prompt?.status === 'expired' || prompt?.status === 'cancelled') return { kind: 'expired' }
  if (prompt?.decision?.behavior === 'deny') {
    return { kind: prompt.optionId === 'clarify' ? 'discussed' : 'skipped' }
  }
  const answers = answersOf(prompt, invocation)
  return answers ? { kind: 'answered', answers } : { kind: 'none' }
}

const PLAN_APPROVALS: Record<string, string> = {
  'plan-auto': 'Approved · auto mode',
  'plan-accept-edits': 'Approved · auto-accept edits',
  'plan-manual': 'Approved · manually approve edits'
}

/** The status line under an ExitPlanMode card. */
export function PlanStatus({ prompt }: { prompt: ChatPrompt | null }) {
  if (!prompt) return null
  if (prompt.status === 'pending') return <StatusText>Waiting for your approval below ↓</StatusText>
  if (prompt.status === 'expired' || prompt.status === 'cancelled') {
    return <StatusText>{EXPIRED_TEXT}</StatusText>
  }
  if (prompt.decision?.behavior === 'allow') {
    return <StatusText>{PLAN_APPROVALS[prompt.optionId ?? ''] ?? 'Approved'}</StatusText>
  }
  const feedback = feedbackOf(prompt)
  if (feedback !== null) return <StatusText>{`Keep planning: ${feedback}`}</StatusText>
  return prompt.decision ? <StatusText>Rejected</StatusText> : null
}

/** Tools whose card shows its own prompt status (no approval state on the shell). */
export const OWN_PROMPT_STATUS = new Set(['AskUserQuestion', 'ExitPlanMode'])

/**
 * The approval state of a tool call that needed one, shown on its card. A plain
 * "Yes" is no state: the call ran, its status says the rest.
 */
export type ToolApproval =
  | { state: 'pending' }
  | { state: 'expired' }
  | { state: 'rejected'; feedback: string | null }
  | { state: 'timed-out' }
  | { state: 'rule'; rule: string }

export function useToolApproval(invocation: ToolInvocation): ToolApproval | null {
  const prompt = usePromptFor(invocation.id)
  const { autoModeAvailable, cwd } = useChatView()
  const provider = useChatProvider()
  if (!prompt || OWN_PROMPT_STATUS.has(invocation.name)) return null
  if (prompt.status === 'pending') return { state: 'pending' }
  if (prompt.status === 'expired' || prompt.status === 'cancelled') return { state: 'expired' }
  if (prompt.decision?.behavior === 'allow') {
    if (!prompt.optionId || prompt.optionId === 'yes') return null
    const row = buildPermissionView(prompt.request, {
      autoModeAvailable: autoModeAvailable ?? false,
      cwd: cwd ?? '',
      agent: provider.agent
    }).options.find((o) => o.id === prompt.optionId)
    return row ? { state: 'rule', rule: row.label.replace(/^Yes, and /, '') } : null
  }
  if (prompt.timedOut) return { state: 'timed-out' }
  if (prompt.decision) return { state: 'rejected', feedback: feedbackOf(prompt) }
  return null
}

function StatusText({ children }: { children: ReactNode }) {
  return <div className="text-2xs text-muted-foreground">{children}</div>
}

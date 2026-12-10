import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject
} from 'react'
import { CheckIcon } from 'lucide-react'
import { cn, useStableCallback } from '@slayzone/ui'
import type { ChatPrompt } from '@slayzone/terminal/client'
import { useChatProvider } from '../ChatViewContext'
import {
  clarifyDecision,
  declineQuestionDecision,
  questionAnswerDecision,
  type QuestionAnnotations
} from './prompt-options'
import { isPlainKey, isTypingTarget, usePromptKeys, type PromptKeyHandler } from './prompt-keys'
import { questionsOf, type AskQuestion } from './question-options'
import { isComposerQuestion, usePendingPrompt } from './usePendingPrompt'
import { usePaneAutoFocus } from '../../pane-auto-focus'

/** The composer column around `el`: focus inside it is the composer's own. */
function composerColumnOf(el: Element | null): Element | null {
  return el?.closest('[data-testid="chat-composer-column"]') ?? null
}

/** Single-select questions with previews get the TUI's preview pane + notes. */
function hasPreviews(q: AskQuestion): boolean {
  return !q.multiSelect && (q.options ?? []).some((o) => typeof o.preview === 'string')
}

/** What the user has answered so far, for the prompt `id`. */
interface Answers {
  id: string | null
  /** Options picked, per question. */
  picks: Record<number, string[]>
  /** A typed answer, per question; it replaces the picks while not empty. */
  typed: Record<number, string>
  /** Notes on a preview, per question. */
  notes: Record<number, string>
  /** The option whose preview is shown, per question (picked or hovered last). */
  shown: Record<number, string>
  /** The keyboard's place: question `q`, option `o`. */
  cursor: { q: number; o: number }
}

const fresh = (id: string | null): Answers => ({
  id,
  picks: {},
  typed: {},
  notes: {},
  shown: {},
  cursor: { q: 0, o: 0 }
})

function answerOf(a: Answers, qi: number): string {
  const typed = (a.typed[qi] ?? '').trim()
  return typed || (a.picks[qi] ?? []).join(', ')
}

export interface QuestionComposerApi {
  prompt: ChatPrompt
  questions: AskQuestion[]
  /** Prompts waiting, this one included ("1 of N"). */
  pendingCount: number
  submitting: boolean
  answers: Answers
  /** Every question has an answer. */
  canSubmit: boolean
  /** The question the answer field types for. */
  fieldQuestion: number
  pick: (qi: number, oi: number) => void
  show: (qi: number, label: string) => void
  setTyped: (text: string) => void
  setNote: (qi: number, text: string) => void
  onFieldKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  submit: () => void
  decline: () => void
  clarify: () => void
}

/**
 * AskUserQuestion, answered in the composer: the questions sit on top of it,
 * the answer field replaces its input. Null while no question waits (other
 * prompts are the dock's).
 *
 * One single-select question without previews sends on the pick. Otherwise a
 * pick moves on to the next question, and Send answer sends them all.
 *
 * Keys, as in the TUI: 1–9 pick an option of the current question (the number
 * after the last one goes to the answer field, as does any letter), ↑/↓ move,
 * Enter picks — on a picked row, sends —, Tab / → and Shift+Tab / ← switch
 * question, Esc skips. In the answer field Enter sends, Shift+Enter is a new
 * line.
 */
export function useQuestionComposer({
  fieldRef,
  blockRef,
  keysRef,
  autoFocus = false,
  restoreFocus
}: {
  /** The answer field (the caller renders it in place of its input). */
  fieldRef: RefObject<HTMLTextAreaElement | null>
  /** The questions' block (`QuestionComposerBlock`). */
  blockRef: RefObject<HTMLDivElement | null>
  keysRef?: RefObject<PromptKeyHandler | null>
  /** Take focus when a question arrives and nothing else is being typed (the active tab). */
  autoFocus?: boolean
  /** Focus the composer's own input once the question is answered. */
  restoreFocus?: () => void
}): QuestionComposerApi | null {
  const { pending, current, submitting, answer } = usePendingPrompt()
  const prompt = current && isComposerQuestion(current) ? current : null
  const id = prompt?.requestId ?? null
  const questions = prompt ? questionsOf(prompt.input) : []

  const [stored, setAnswers] = useState<Answers>(() => fresh(id))
  // A new prompt starts blank (adjusted during render, not in an effect).
  const answers = stored.id === id ? stored : fresh(id)
  if (stored.id !== id) setAnswers(answers)

  const last = Math.max(0, questions.length - 1)
  const fieldQuestion = Math.min(answers.cursor.q, last)
  const canSubmitWith = (a: Answers): boolean =>
    questions.length > 0 && questions.every((_q, qi) => answerOf(a, qi).length > 0)
  const canSubmit = canSubmitWith(answers)
  /** The one question this prompt asks sends on its pick. */
  const instant = questions.length === 1 && !questions[0].multiSelect && !hasPreviews(questions[0])

  const update = (next: Answers): void => setAnswers(next)

  const submitWith = (a: Answers): void => {
    if (!prompt || submitting || !canSubmitWith(a)) return
    const byQuestion: Record<string, string> = {}
    const annotations: QuestionAnnotations = {}
    questions.forEach((q, qi) => {
      const text = answerOf(a, qi)
      if (text) byQuestion[q.question] = text
      if (!hasPreviews(q) || (a.typed[qi] ?? '').trim()) return
      const picked = (a.picks[qi] ?? [])[0]
      const preview = q.options.find((o) => o.label === picked)?.preview
      const note = (a.notes[qi] ?? '').trim()
      if (preview || note) {
        annotations[q.question] = {
          ...(preview ? { preview } : {}),
          ...(note ? { notes: note } : {})
        }
      }
    })
    void answer('answer', questionAnswerDecision(prompt.input, byQuestion, annotations))
  }

  const pick = (qi: number, oi: number): void => {
    const q = questions[qi]
    const label = q?.options[oi]?.label
    if (!q || label === undefined || submitting) return
    const cur = answers.picks[qi] ?? []
    const picks = q.multiSelect
      ? cur.includes(label)
        ? cur.filter((l) => l !== label)
        : [...cur, label]
      : [label]
    const moveOn = !q.multiSelect && qi < last
    const next: Answers = {
      ...answers,
      picks: { ...answers.picks, [qi]: picks },
      typed: { ...answers.typed, [qi]: '' },
      shown: { ...answers.shown, [qi]: label },
      cursor: moveOn ? { q: qi + 1, o: 0 } : { q: qi, o: oi }
    }
    update(next)
    if (instant) submitWith(next)
  }

  /** Move the keyboard's place; a question with previews shows the option there. */
  const moveTo = (q: number, o: number): void => {
    const label = questions[q]?.options[o]?.label
    update({
      ...answers,
      cursor: { q, o },
      shown: label && hasPreviews(questions[q]) ? { ...answers.shown, [q]: label } : answers.shown
    })
  }

  const decline = (): void => {
    if (!prompt || submitting) return
    void answer('decline', declineQuestionDecision())
  }

  const clarify = (): void => {
    if (!prompt || submitting) return
    const byQuestion: Record<string, string> = {}
    const notes: Record<string, string> = {}
    questions.forEach((q, qi) => {
      const text = answerOf(answers, qi)
      if (text) byQuestion[q.question] = text
      const note = (answers.notes[qi] ?? '').trim()
      if (note && hasPreviews(q)) notes[q.question] = note
    })
    void answer('clarify', clarifyDecision(questions, byQuestion, notes))
  }

  const focusField = (): void => fieldRef.current?.focus()

  usePromptKeys(prompt ? keysRef : undefined, (e) => {
    if (e.defaultPrevented || !prompt) return false
    if (e.key === 'Escape' && isPlainKey(e) && !e.shiftKey) {
      decline()
      return true
    }
    if (isTypingTarget(document.activeElement) || !isPlainKey(e) || submitting) return false
    const { q: qi, o: oi } = answers.cursor
    const q = questions[qi]
    if (!q) return false
    const rows = q.options.length
    if (/^[1-9]$/.test(e.key) && !e.shiftKey) {
      const n = Number(e.key) - 1
      if (n < rows) pick(qi, n)
      else if (n === rows) focusField()
      else return false
      return true
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (rows > 0) moveTo(qi, (oi + (e.key === 'ArrowDown' ? 1 : -1) + rows) % rows)
      return true
    }
    const next = (e.key === 'Tab' && !e.shiftKey) || e.key === 'ArrowRight'
    const prev = (e.key === 'Tab' && e.shiftKey) || e.key === 'ArrowLeft'
    if (next || prev) {
      moveTo(Math.max(0, Math.min(last, qi + (next ? 1 : -1))), 0)
      return true
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      const label = q.options[oi]?.label
      const picked = label !== undefined && (answers.picks[qi] ?? []).includes(label)
      if (picked && canSubmit) submitWith(answers)
      else if (picked) moveTo(Math.min(last, qi + 1), 0)
      else pick(qi, oi)
      return true
    }
    // A letter starts a typed answer: the field takes focus and the key types there.
    if (e.key.length === 1) focusField()
    return false
  })

  // A new question takes focus like the TUI's dialog — unless the user is typing
  // in a field outside the composer.
  const paneAutoFocus = usePaneAutoFocus()
  const mayAutoFocus = useEffectEvent(() => paneAutoFocus)
  useEffect(() => {
    if (!autoFocus || !id || !mayAutoFocus()) return
    const active = document.activeElement as HTMLElement | null
    const elsewhere = active && !composerColumnOf(blockRef.current)?.contains(active)
    const typing =
      elsewhere && isTypingTarget(active) && (active as HTMLTextAreaElement).value !== ''
    if (!typing) blockRef.current?.focus()
  }, [autoFocus, id, blockRef])

  // Answered: the composer's input is back — it takes focus if the question had
  // it (the block and the field it had focus in are gone: focus is on the body).
  const restore = useStableCallback(() => restoreFocus?.())
  const lastIdRef = useRef<string | null>(id)
  useEffect(() => {
    const had = lastIdRef.current
    lastIdRef.current = id
    if (!had || id) return
    const active = document.activeElement
    if ((!active || active === document.body) && mayAutoFocus()) restore()
  }, [id, restore])

  if (!prompt) return null
  return {
    prompt,
    questions,
    pendingCount: pending.length,
    submitting,
    answers,
    canSubmit,
    fieldQuestion,
    pick,
    show: (qi, label) => update({ ...answers, shown: { ...answers.shown, [qi]: label } }),
    setTyped: (text) =>
      update({
        ...answers,
        typed: { ...answers.typed, [fieldQuestion]: text },
        picks: text ? { ...answers.picks, [fieldQuestion]: [] } : answers.picks
      }),
    setNote: (qi, text) => update({ ...answers, notes: { ...answers.notes, [qi]: text } }),
    onFieldKeyDown: (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
      e.preventDefault()
      if (canSubmit) {
        submitWith(answers)
        return
      }
      if (!answerOf(answers, fieldQuestion)) return
      const open = questions.findIndex((_q, qi) => !answerOf(answers, qi))
      if (open !== -1) update({ ...answers, cursor: { q: open, o: 0 } })
    },
    submit: () => submitWith(answers),
    decline,
    clarify
  }
}

/** The answer field's hint: which question a typed answer is for, when there are several. */
export function answerPlaceholder(api: QuestionComposerApi): string {
  if (api.questions.length < 2) return 'Or type an answer…'
  const q = api.questions[api.fieldQuestion]
  return `Or type an answer for ${q.header || `question ${api.fieldQuestion + 1}`}…`
}

/** A question's header as a small outlined tag. */
export function QuestionTag({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded-[5px] border border-border px-1.5 text-3xs font-semibold uppercase leading-4 tracking-wider text-muted-foreground">
      {children}
    </span>
  )
}

/** The questions on top of the composer: a hairline list of options per question. */
export function QuestionComposerBlock({
  api,
  blockRef
}: {
  api: QuestionComposerApi
  blockRef: RefObject<HTMLDivElement | null>
}) {
  const provider = useChatProvider()
  const { questions, answers, submitting } = api
  const count = questions.length
  return (
    <div
      ref={blockRef}
      tabIndex={-1}
      data-question-composer
      aria-label={`${provider.agent} is waiting for your answer`}
      className="max-h-[55vh] overflow-y-auto border-b border-border px-3.5 py-4.5 focus:outline-none"
    >
      <div className="mx-0.5 mb-3.5 flex items-center gap-1.5 text-2xs font-semibold text-info-foreground">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-info animate-pulse" />
        <span>
          {count > 1 ? `${provider.agent} asks · ${count} questions` : `${provider.agent} asks`}
        </span>
        {api.pendingCount > 1 && (
          <span className="ml-auto font-normal text-muted-foreground">1 of {api.pendingCount}</span>
        )}
      </div>
      {count === 0 && <div className="text-sm text-muted-foreground">No questions provided.</div>}
      {questions.map((q, qi) => {
        const previews = hasPreviews(q)
        const picks = answers.typed[qi]?.trim() ? [] : (answers.picks[qi] ?? [])
        const shownLabel = answers.shown[qi] ?? picks[0] ?? q.options[0]?.label
        const preview = q.options.find((o) => o.label === shownLabel)?.preview
        return (
          <div key={qi} className={cn(qi > 0 && 'mt-3 border-t border-border pt-2.5')}>
            <div className="mx-0.5 mb-2.5 flex items-baseline gap-2 text-sm">
              <span className="min-w-0 flex-1 font-medium text-foreground">{q.question}</span>
              {q.multiSelect && (
                <span className="whitespace-nowrap text-2xs text-muted-foreground">Pick any</span>
              )}
              {q.header && <QuestionTag>{q.header}</QuestionTag>}
            </div>
            <div className={cn(previews && 'grid grid-cols-2 gap-3')}>
              <div className="grid content-start overflow-hidden rounded-[10px] border border-border">
                {q.options.map((opt, oi) => {
                  const on = picks.includes(opt.label)
                  const keyFocus = answers.cursor.q === qi && answers.cursor.o === oi
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      aria-pressed={on}
                      data-key-focus={keyFocus ? 'true' : undefined}
                      disabled={submitting}
                      onClick={() => api.pick(qi, oi)}
                      onMouseEnter={() => {
                        if (previews) api.show(qi, opt.label)
                      }}
                      className={cn(
                        'flex w-full items-start gap-2.5 border-t border-border p-2.5 text-left text-xs transition-colors first:border-t-0',
                        on
                          ? 'bg-info text-info-contrast'
                          : cn('text-foreground hover:bg-accent/60', keyFocus && 'bg-accent/60'),
                        on && keyFocus && 'ring-1 ring-inset ring-info-contrast/50',
                        submitting && 'cursor-not-allowed opacity-60'
                      )}
                    >
                      <span
                        className={cn(
                          'w-2.5 shrink-0 pt-px font-mono text-2xs',
                          on ? 'opacity-85' : 'text-muted-foreground'
                        )}
                      >
                        {oi + 1}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="font-medium">{opt.label}</span>
                        {opt.description && (
                          <span className={on ? 'opacity-85' : 'text-muted-foreground'}>
                            {opt.description}
                          </span>
                        )}
                      </span>
                      <span aria-hidden className="flex w-3.5 shrink-0 justify-center pt-px">
                        {on && <CheckIcon className="size-3.5" />}
                      </span>
                    </button>
                  )
                })}
              </div>
              {previews && (
                <div className="grid min-w-0 content-start gap-1.5">
                  <pre className="max-h-48 overflow-auto rounded-md border border-border bg-surface-1 px-2 py-1.5 font-mono text-2xs whitespace-pre">
                    {preview ?? 'No preview available'}
                  </pre>
                  <textarea
                    disabled={submitting}
                    value={answers.notes[qi] ?? ''}
                    onChange={(e) => api.setNote(qi, e.target.value)}
                    placeholder="Add notes on this design…"
                    rows={2}
                    className="w-full rounded-md border border-input bg-input/30 px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-info focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

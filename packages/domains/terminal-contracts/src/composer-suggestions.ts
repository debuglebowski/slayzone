/**
 * Composer suggestions: user-configured prompts shown as pill badges above a chat's
 * composer (desktop and mobile). A click sends the badge's prompt the way a submit
 * does.
 *
 * Stored as one hub setting a project may override (settings-core registry,
 * plans/settings-by-scope.md): the hub's list applies to every project's chats, a
 * project's own list — even an empty one — replaces it. Clients read the value that
 * applies to a task with `settings.effective({ key, taskId })`, so the resolution
 * (project → hub → none) is the hub's one resolver, never re-done here.
 */

/** Settings key (hub-scoped, project-overridable): a JSON array of suggestions. */
export const COMPOSER_SUGGESTIONS_SETTING = 'chat_composer_suggestions'

/**
 * When a badge shows: `always`, at any time the chat can take a message;
 * `new-chat`, only while the chat has no messages yet; `has-messages`, only once it
 * has some.
 */
export type ComposerSuggestionShowIn = 'always' | 'new-chat' | 'has-messages'

export const COMPOSER_SUGGESTION_SHOW_IN: readonly ComposerSuggestionShowIn[] = [
  'always',
  'new-chat',
  'has-messages'
]

export interface ComposerSuggestion {
  /** Stable within one list (React key, edits). */
  id: string
  /** The badge's text. */
  label: string
  /** What a click sends. */
  prompt: string
  showIn: ComposerSuggestionShowIn
  /**
   * The badge text is the prompt's first line (`label` holds it, shortened), stored
   * as an empty label so it follows later prompt edits.
   */
  labelFromPrompt?: boolean
}

/** Longest badge text kept; a longer label is cut (the prompt is never cut). */
export const COMPOSER_SUGGESTION_LABEL_MAX = 80

/** A label for a suggestion saved without one: the prompt's first line, shortened. */
export function composerLabelFromPrompt(prompt: string): string {
  const line = prompt.split('\n', 1)[0]?.trim() ?? ''
  return line.length > 40 ? `${line.slice(0, 39)}…` : line
}

/**
 * The suggestions stored in `raw` (the setting's value). Lenient: anything that is
 * not a JSON array reads as none, an entry without a prompt is dropped, a missing
 * label falls back to the prompt's first line (`labelFromPrompt`), an unknown
 * `showIn` is `always`, and
 * missing or repeated ids are made unique.
 */
export function parseComposerSuggestions(raw: string | null | undefined): ComposerSuggestion[] {
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const seen = new Set<string>()
  const out: ComposerSuggestion[] = []
  data.forEach((entry: unknown, index) => {
    if (!entry || typeof entry !== 'object') return
    const e = entry as Record<string, unknown>
    const prompt = typeof e.prompt === 'string' ? e.prompt.trim() : ''
    if (!prompt) return
    const ownLabel = typeof e.label === 'string' ? e.label.trim() : ''
    const label = ownLabel || composerLabelFromPrompt(prompt)
    let id = typeof e.id === 'string' && e.id ? e.id : `s${index}`
    while (seen.has(id)) id = `${id}-${index}`
    seen.add(id)
    out.push({
      id,
      label: label.slice(0, COMPOSER_SUGGESTION_LABEL_MAX),
      prompt,
      showIn: COMPOSER_SUGGESTION_SHOW_IN.find((v) => v === e.showIn) ?? 'always',
      ...(ownLabel ? {} : { labelFromPrompt: true })
    })
  })
  return out
}

/**
 * The setting's value for `list`. Entries without a prompt are left out (the
 * editor keeps half-typed rows on screen, never in the setting).
 */
export function serializeComposerSuggestions(list: readonly ComposerSuggestion[]): string {
  return JSON.stringify(
    list
      .filter((s) => s.prompt.trim() !== '')
      .map((s) => ({
        id: s.id,
        label: s.labelFromPrompt ? '' : s.label.trim(),
        prompt: s.prompt.trim(),
        showIn: s.showIn
      }))
  )
}

/** What decides which badges a chat shows. */
export interface ComposerSuggestionsChatState {
  /** The chat has at least one message (its history is loaded and not empty). */
  hasMessages: boolean
  /** A turn runs: the agent is busy, so a badge would only queue behind it. */
  busy: boolean
  /**
   * Nothing can be sent from the composer right now: it is hidden (the chat did not
   * open, the task is moving), its history is still loading, or the session ended.
   */
  blocked: boolean
  /**
   * The agent asked something the user must answer first: a pending prompt (the
   * prompt dock) or a plan to review. A `/btw` side question does not count — it
   * is answered aside and never stops the conversation.
   */
  questionOpen: boolean
}

/**
 * The badges to show, in their configured order: none while the chat is busy,
 * blocked or waiting for an answer; otherwise every `always` badge, plus the
 * `new-chat` ones while the chat has no messages and the `has-messages` ones once
 * it has some.
 */
export function visibleComposerSuggestions(
  list: readonly ComposerSuggestion[],
  state: ComposerSuggestionsChatState
): ComposerSuggestion[] {
  if (list.length === 0 || state.busy || state.blocked || state.questionOpen) return []
  return list.filter(
    (s) =>
      s.showIn === 'always' || (s.showIn === 'new-chat' ? !state.hasMessages : state.hasMessages)
  )
}

import type { ComposerSuggestion } from '@slayzone/terminal-contracts'

/**
 * The suggestion badges above the composer's input: one pill per prompt, in the
 * configured order, wrapping onto more rows when the column is narrow. A click
 * sends the badge's prompt (the panel decides how, see `sendSuggestion`). The
 * caller passes only the badges to show (`visibleComposerSuggestions`); none
 * renders nothing.
 */
export function ComposerSuggestionBadges({
  suggestions,
  onPick
}: {
  suggestions: readonly ComposerSuggestion[]
  onPick: (suggestion: ComposerSuggestion) => void
}) {
  if (suggestions.length === 0) return null
  return (
    <div
      role="group"
      aria-label="Suggested prompts"
      data-testid="chat-composer-suggestions"
      className="mb-1.5 flex flex-wrap gap-1.5 px-1"
    >
      {suggestions.map((s) => (
        <button
          key={s.id}
          type="button"
          data-testid="chat-composer-suggestion"
          data-suggestion-id={s.id}
          title={s.prompt}
          onClick={() => onPick(s)}
          className="max-w-full truncate rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {s.label}
        </button>
      ))}
    </div>
  )
}

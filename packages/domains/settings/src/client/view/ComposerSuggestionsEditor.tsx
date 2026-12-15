import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  safeRandomUUID
} from '@slayzone/ui'
import {
  COMPOSER_SUGGESTION_LABEL_MAX,
  parseComposerSuggestions,
  serializeComposerSuggestions,
  type ComposerSuggestion,
  type ComposerSuggestionShowIn
} from '@slayzone/terminal-contracts'

const SHOW_IN_OPTIONS: Array<{ value: ComposerSuggestionShowIn; label: string }> = [
  { value: 'always', label: 'Always' },
  { value: 'new-chat', label: 'New chat only' }
]

/**
 * Edits a list of composer suggestions (the badges above a chat's composer): label,
 * prompt and when it shows, plus add / remove / move. `value` is the stored setting
 * (`undefined` while loading); `onSave` gets the new setting value. Text saves on
 * blur, everything else at once. A row without a prompt stays on screen but is not
 * saved, so a just-added row survives the save of another one.
 */
export function ComposerSuggestionsEditor({
  value,
  disabled,
  onSave
}: {
  value: string | null | undefined
  disabled?: boolean
  onSave: (value: string) => void
}) {
  const [draft, setDraft] = useState<ComposerSuggestion[]>(() => parseComposerSuggestions(value))
  // The value this editor saved last: its echo must not re-seed (and so drop the
  // rows still being typed); any other new value does.
  const [saved, setSaved] = useState<string | null>(null)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== undefined && value !== saved) {
      setDraft(parseComposerSuggestions(value))
      setSaved(null)
    }
  }

  const commit = (next: ComposerSuggestion[]): void => {
    setDraft(next)
    const serialized = serializeComposerSuggestions(next)
    const current = saved ?? serializeComposerSuggestions(parseComposerSuggestions(value))
    if (serialized === current) return
    setSaved(serialized)
    onSave(serialized)
  }
  const edit = (id: string, patch: Partial<ComposerSuggestion>): ComposerSuggestion[] =>
    draft.map((s) => (s.id === id ? { ...s, ...patch } : s))
  const move = (index: number, by: -1 | 1): void => {
    const next = [...draft]
    const [row] = next.splice(index, 1)
    if (!row) return
    next.splice(index + by, 0, row)
    commit(next)
  }

  return (
    <div
      className="divide-y divide-border overflow-hidden rounded-lg border"
      data-testid="composer-suggestions-editor"
    >
      {draft.length === 0 && (
        <p
          className="px-4 py-3 text-sm text-muted-foreground"
          data-testid="composer-suggestions-empty"
        >
          No suggestions
        </p>
      )}
      {draft.map((s, index) => (
        <div key={s.id} className="space-y-2 p-3" data-testid="composer-suggestion-row">
          <div className="flex items-center gap-2">
            <Input
              value={s.label}
              maxLength={COMPOSER_SUGGESTION_LABEL_MAX}
              placeholder="Badge text (defaults to the prompt)"
              aria-label="Badge text"
              disabled={disabled}
              className="h-8 min-w-0 flex-1"
              data-testid="composer-suggestion-label"
              onChange={(e) => setDraft(edit(s.id, { label: e.target.value }))}
              onBlur={() => commit(draft)}
            />
            <Select
              value={s.showIn}
              disabled={disabled}
              onValueChange={(v) =>
                commit(edit(s.id, { showIn: v === 'new-chat' ? 'new-chat' : 'always' }))
              }
            >
              <SelectTrigger
                className="h-8 w-36 shrink-0"
                aria-label="Show in"
                data-testid="composer-suggestion-show-in"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                {SHOW_IN_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <IconButton
              variant="ghost"
              size="icon-sm"
              aria-label="Move up"
              disabled={disabled || index === 0}
              onClick={() => move(index, -1)}
              data-testid="composer-suggestion-up"
            >
              <ArrowUp className="size-3.5" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-sm"
              aria-label="Move down"
              disabled={disabled || index === draft.length - 1}
              onClick={() => move(index, 1)}
              data-testid="composer-suggestion-down"
            >
              <ArrowDown className="size-3.5" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-sm"
              aria-label="Remove"
              disabled={disabled}
              onClick={() => commit(draft.filter((d) => d.id !== s.id))}
              data-testid="composer-suggestion-remove"
            >
              <X className="size-3.5" />
            </IconButton>
          </div>
          <Textarea
            value={s.prompt}
            placeholder="Prompt to send"
            aria-label="Prompt"
            disabled={disabled}
            className="min-h-9"
            rows={2}
            data-testid="composer-suggestion-prompt"
            onChange={(e) => setDraft(edit(s.id, { prompt: e.target.value }))}
            onBlur={() => commit(draft)}
          />
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="h-10 w-full justify-start rounded-none px-4 text-muted-foreground"
        disabled={disabled}
        onClick={() =>
          setDraft([...draft, { id: safeRandomUUID(), label: '', prompt: '', showIn: 'always' }])
        }
        data-testid="composer-suggestion-add"
      >
        <Plus className="size-3.5" />
        Add suggestion
      </Button>
    </div>
  )
}

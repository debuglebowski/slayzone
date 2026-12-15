import { useState } from 'react'
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { cn, IconButton, Input, SegmentedControl, Textarea, safeRandomUUID } from '@slayzone/ui'
import {
  COMPOSER_SUGGESTION_LABEL_MAX,
  COMPOSER_SUGGESTION_SHOW_IN,
  composerLabelFromPrompt,
  parseComposerSuggestions,
  serializeComposerSuggestions,
  type ComposerSuggestion,
  type ComposerSuggestionShowIn
} from '@slayzone/terminal-contracts'

/** What each "Shows in" choice reads as, and what it means. */
const SHOW_IN: Record<ComposerSuggestionShowIn, { label: string; hint: string }> = {
  always: { label: 'Always', hint: 'Whenever the chat can take a message' },
  'new-chat': { label: 'New chat', hint: 'Until the chat’s first message' },
  'has-messages': { label: 'With messages', hint: 'Once the chat has messages' }
}

/** `list` with the card `activeId` moved to where `overId` is (unchanged: the same list). */
export function reorderSuggestions(
  list: ComposerSuggestion[],
  activeId: string,
  overId: string | null
): ComposerSuggestion[] {
  if (!overId || activeId === overId) return list
  const from = list.findIndex((s) => s.id === activeId)
  const to = list.findIndex((s) => s.id === overId)
  if (from < 0 || to < 0) return list
  return arrayMove(list, from, to)
}

/**
 * Edits a list of composer suggestions (the badges above a chat's composer). Each
 * suggestion is a card: its prompt, its badge (the prompt's first line until given
 * its own text) and when it shows; cards are added, removed and dragged into order.
 * `value` is the stored setting (`undefined` while loading); `onSave` gets the new
 * setting value. Text saves on blur, everything else at once. A card without a
 * prompt stays on screen but is not saved, so a just-added card survives the save
 * of another one.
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
  // cards still being typed); any other new value does.
  const [saved, setSaved] = useState<string | null>(null)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== undefined && value !== saved) {
      setDraft(parseComposerSuggestions(value))
      setSaved(null)
    }
  }
  // The card just added: its prompt takes the focus.
  const [focusId, setFocusId] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const commit = (next: ComposerSuggestion[]): void => {
    setDraft(next)
    const serialized = serializeComposerSuggestions(next)
    const current = saved ?? serializeComposerSuggestions(parseComposerSuggestions(value))
    if (serialized === current) return
    setSaved(serialized)
    onSave(serialized)
  }
  // A badge that follows its prompt is re-derived on every prompt edit.
  const edit = (id: string, patch: Partial<ComposerSuggestion>): ComposerSuggestion[] =>
    draft.map((s) => {
      if (s.id !== id) return s
      const next = { ...s, ...patch }
      return next.labelFromPrompt ? { ...next, label: composerLabelFromPrompt(next.prompt) } : next
    })
  const onDragEnd = ({ active, over }: DragEndEvent): void =>
    commit(reorderSuggestions(draft, String(active.id), over ? String(over.id) : null))
  const add = (): void => {
    const id = safeRandomUUID()
    setFocusId(id)
    setDraft([...draft, { id, label: '', prompt: '', showIn: 'always', labelFromPrompt: true }])
  }

  return (
    <div className="space-y-2" data-testid="composer-suggestions-editor">
      {draft.length === 0 && (
        <p
          className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground"
          data-testid="composer-suggestions-empty"
        >
          No suggestions yet
        </p>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={draft.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          {draft.map((s) => (
            <SuggestionCard
              key={s.id}
              suggestion={s}
              disabled={disabled}
              autoFocus={s.id === focusId}
              onPromptChange={(prompt) => setDraft(edit(s.id, { prompt }))}
              onPromptBlur={() => commit(draft)}
              onLabel={(label) =>
                commit(
                  edit(
                    s.id,
                    label === null ? { labelFromPrompt: true } : { label, labelFromPrompt: false }
                  )
                )
              }
              onShowIn={(showIn) => commit(edit(s.id, { showIn }))}
              onRemove={() => commit(draft.filter((d) => d.id !== s.id))}
            />
          ))}
        </SortableContext>
      </DndContext>
      <button
        type="button"
        disabled={disabled}
        onClick={add}
        className="flex h-10 w-full items-center gap-2 rounded-lg border border-dashed px-3 text-sm text-muted-foreground transition-colors outline-none hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        data-testid="composer-suggestion-add"
      >
        <Plus className="size-4" />
        Add suggestion
      </button>
    </div>
  )
}

/**
 * One suggestion: a drag handle, the prompt, the badge (click to give it its own
 * text; emptied, it goes back to the prompt), when it shows, and remove.
 * `onLabel(null)` = the badge follows the prompt again.
 */
function SuggestionCard({
  suggestion: s,
  disabled,
  autoFocus,
  onPromptChange,
  onPromptBlur,
  onLabel,
  onShowIn,
  onRemove
}: {
  suggestion: ComposerSuggestion
  disabled?: boolean
  autoFocus: boolean
  onPromptChange: (prompt: string) => void
  onPromptBlur: () => void
  onLabel: (label: string | null) => void
  onShowIn: (showIn: ComposerSuggestionShowIn) => void
  onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: s.id,
    disabled
  })
  const [labelDraft, setLabelDraft] = useState<string | null>(null)
  const editing = labelDraft !== null

  const startEdit = (): void => setLabelDraft(s.label)
  const endEdit = (): void => {
    if (labelDraft === null) return
    setLabelDraft(null)
    const text = labelDraft.trim()
    // Unchanged (a badge that follows its prompt shows the prompt's line): nothing.
    if (text === s.label) return
    if (text === '') {
      if (!s.labelFromPrompt) onLabel(null)
      return
    }
    onLabel(text)
  }

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'flex gap-1.5 rounded-lg border bg-card py-3 pr-2 pl-1.5',
        isDragging && 'relative z-10 shadow-lg ring-1 ring-ring'
      )}
      data-testid="composer-suggestion-row"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={disabled}
        aria-label="Drag to reorder"
        className="mt-1.5 flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-50"
        data-testid="composer-suggestion-drag"
      >
        <GripVertical className="size-4" />
      </button>
      <div className="min-w-0 flex-1 space-y-2.5">
        <Textarea
          value={s.prompt}
          placeholder="What a click sends, e.g. Review the diff"
          aria-label="Prompt"
          disabled={disabled}
          autoFocus={autoFocus}
          rows={1}
          className="min-h-9 resize-none"
          data-testid="composer-suggestion-prompt"
          onChange={(e) => onPromptChange(e.target.value)}
          onBlur={onPromptBlur}
        />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-xs text-muted-foreground">Badge</span>
            {editing ? (
              <Input
                autoFocus
                value={labelDraft}
                maxLength={COMPOSER_SUGGESTION_LABEL_MAX}
                placeholder="The prompt’s first line"
                aria-label="Badge text"
                className="h-6 w-56 rounded-full px-2.5 text-xs md:text-xs"
                data-testid="composer-suggestion-label"
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={endEdit}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  endEdit()
                }}
              />
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={startEdit}
                title="Edit the badge text"
                className="group/badge flex max-w-56 min-w-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground transition-colors outline-none hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                data-testid="composer-suggestion-badge"
              >
                <span className={cn('truncate', !s.label && 'italic')}>
                  {s.label || 'The prompt’s first line'}
                </span>
                <Pencil
                  aria-hidden
                  className="size-3 shrink-0 opacity-0 transition-opacity group-hover/badge:opacity-100 group-focus-visible/badge:opacity-100"
                />
              </button>
            )}
            {!editing && !s.labelFromPrompt && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onLabel(null)}
                title="Use the prompt’s first line as the badge text"
                className="flex shrink-0 items-center gap-1 rounded text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                data-testid="composer-suggestion-use-prompt"
              >
                <RotateCcw className="size-3" />
                Use prompt
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Shows in</span>
            <SegmentedControl
              label="Shows in"
              value={s.showIn}
              options={COMPOSER_SUGGESTION_SHOW_IN.map(
                (v) =>
                  [
                    v,
                    <span key={v} title={SHOW_IN[v].hint}>
                      {SHOW_IN[v].label}
                    </span>
                  ] as const
              )}
              onChange={onShowIn}
              disabled={disabled ? COMPOSER_SUGGESTION_SHOW_IN : undefined}
              testIdPrefix="composer-suggestion-show-in"
            />
          </div>
        </div>
      </div>
      <IconButton
        variant="ghost"
        size="icon-sm"
        aria-label="Remove"
        disabled={disabled}
        onClick={onRemove}
        className="text-muted-foreground hover:text-destructive"
        data-testid="composer-suggestion-remove"
      >
        <Trash2 className="size-3.5" />
      </IconButton>
    </div>
  )
}

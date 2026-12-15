import { useId, useState } from 'react'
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
import { ChevronRight, GripVertical, Plus, Trash2 } from 'lucide-react'
import {
  Button,
  cn,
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
  COMPOSER_SUGGESTION_SHOW_IN,
  composerLabelFromPrompt,
  parseComposerSuggestions,
  serializeComposerSuggestions,
  type ComposerSuggestion,
  type ComposerSuggestionShowIn
} from '@slayzone/terminal-contracts'

/** What each "Shows in" choice reads as, and what it means. */
const SHOW_IN: Record<ComposerSuggestionShowIn, { label: string; hint: string }> = {
  always: { label: 'Always', hint: 'In every chat' },
  'new-chat': { label: 'New chat', hint: 'Until the chat’s first message' },
  'has-messages': { label: 'With messages', hint: 'Once the chat has messages' }
}

/** `list` with `activeId` moved to where `overId` is (no move: the same list). */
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
 * Edits a list of composer suggestions (the badges above a chat's composer): one
 * line per suggestion (its badge, its prompt when the badge has its own text, when
 * it shows); a click opens it to edit the prompt, the badge text (empty = the
 * prompt's first line) and when it shows. Lines are added, deleted and dragged into
 * order. `value` is the stored setting (`undefined` while loading); `onSave` gets
 * the new setting value. Text saves on blur, everything else at once. A line
 * without a prompt stays on screen but is not saved, so a just-added one survives
 * the save of another.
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
  // lines still being typed); any other new value does.
  const [saved, setSaved] = useState<string | null>(null)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== undefined && value !== saved) {
      setDraft(parseComposerSuggestions(value))
      setSaved(null)
    }
  }
  const [openId, setOpenId] = useState<string | null>(null)
  // The line just added: its prompt takes the focus.
  const [addedId, setAddedId] = useState<string | null>(null)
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
  // A badge without text of its own shows the prompt's first line, re-derived on
  // every prompt edit.
  const edit = (id: string, patch: Partial<ComposerSuggestion>): ComposerSuggestion[] =>
    draft.map((s) => {
      if (s.id !== id) return s
      const next = { ...s, ...patch }
      return next.labelFromPrompt ? { ...next, label: composerLabelFromPrompt(next.prompt) } : next
    })
  const add = (): void => {
    const id = safeRandomUUID()
    setOpenId(id)
    setAddedId(id)
    setDraft([...draft, { id, label: '', prompt: '', showIn: 'always', labelFromPrompt: true }])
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
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }: DragEndEvent) =>
          commit(reorderSuggestions(draft, String(active.id), over ? String(over.id) : null))
        }
      >
        <SortableContext items={draft.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          {draft.map((s) => (
            <SuggestionLine
              key={s.id}
              suggestion={s}
              open={openId === s.id}
              focusPrompt={addedId === s.id}
              disabled={disabled}
              onToggle={() => setOpenId(openId === s.id ? null : s.id)}
              onPromptChange={(prompt) => setDraft(edit(s.id, { prompt }))}
              onLabelChange={(label) =>
                setDraft(
                  edit(
                    s.id,
                    label.trim() === ''
                      ? { labelFromPrompt: true }
                      : { label, labelFromPrompt: false }
                  )
                )
              }
              onTextBlur={() => commit(draft)}
              onShowIn={(showIn) => commit(edit(s.id, { showIn }))}
              onDelete={() => commit(draft.filter((d) => d.id !== s.id))}
            />
          ))}
        </SortableContext>
      </DndContext>
      <button
        type="button"
        disabled={disabled}
        onClick={add}
        className="flex h-10 w-full items-center gap-2 px-3 text-sm text-muted-foreground transition-colors outline-none hover:bg-accent/30 hover:text-foreground focus-visible:bg-accent/30 focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50"
        data-testid="composer-suggestion-add"
      >
        <Plus className="size-3.5" />
        Add suggestion
      </button>
    </div>
  )
}

/**
 * One suggestion: a drag handle and a line (its badge, its prompt when the badge has
 * its own text, when it shows) that opens the suggestion's fields.
 */
function SuggestionLine({
  suggestion: s,
  open,
  focusPrompt,
  disabled,
  onToggle,
  onPromptChange,
  onLabelChange,
  onTextBlur,
  onShowIn,
  onDelete
}: {
  suggestion: ComposerSuggestion
  open: boolean
  focusPrompt: boolean
  disabled?: boolean
  onToggle: () => void
  onPromptChange: (prompt: string) => void
  onLabelChange: (label: string) => void
  onTextBlur: () => void
  onShowIn: (showIn: ComposerSuggestionShowIn) => void
  onDelete: () => void
}) {
  const id = useId()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: s.id,
    disabled
  })

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'group bg-card',
        open && 'bg-surface-1',
        isDragging && 'relative z-10 shadow-lg'
      )}
      data-testid="composer-suggestion-row"
    >
      <div className="flex h-11 items-center pl-2 transition-colors hover:bg-accent/30 has-[button:focus-visible]:bg-accent/30">
        <button
          type="button"
          {...attributes}
          {...listeners}
          disabled={disabled}
          aria-label="Drag to reorder"
          className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground opacity-50 transition-opacity outline-none group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 active:cursor-grabbing disabled:pointer-events-none disabled:opacity-30"
          data-testid="composer-suggestion-drag"
        >
          <GripVertical className="size-4" />
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex h-full min-w-0 flex-1 items-center gap-3 pr-3 pl-2 text-left outline-none"
          data-testid="composer-suggestion-toggle"
        >
          <span
            className={cn(
              'max-w-[45%] shrink-0 truncate rounded-full border border-border px-2.5 py-0.5 text-xs',
              s.label ? 'text-foreground' : 'text-muted-foreground italic'
            )}
            data-testid="composer-suggestion-badge"
          >
            {s.label || 'New suggestion'}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {s.labelFromPrompt ? '' : s.prompt.split('\n', 1)[0]}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{SHOW_IN[s.showIn].label}</span>
          <ChevronRight
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90'
            )}
          />
        </button>
      </div>
      {open && (
        <div className="space-y-3.5 pt-1 pr-4 pb-4 pl-10">
          <div className="space-y-1.5">
            <label htmlFor={`${id}-prompt`} className="block text-xs text-muted-foreground">
              Prompt
            </label>
            <Textarea
              id={`${id}-prompt`}
              value={s.prompt}
              placeholder="Sent when the badge is clicked"
              disabled={disabled}
              autoFocus={focusPrompt}
              rows={2}
              className="min-h-14"
              data-testid="composer-suggestion-prompt"
              onChange={(e) => onPromptChange(e.target.value)}
              onBlur={onTextBlur}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={`${id}-label`} className="block text-xs text-muted-foreground">
                Badge text
              </label>
              <Input
                id={`${id}-label`}
                value={s.labelFromPrompt ? '' : s.label}
                placeholder={composerLabelFromPrompt(s.prompt) || 'The prompt’s first line'}
                maxLength={COMPOSER_SUGGESTION_LABEL_MAX}
                disabled={disabled}
                className="h-8"
                data-testid="composer-suggestion-label"
                onChange={(e) => onLabelChange(e.target.value)}
                onBlur={onTextBlur}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={`${id}-show-in`} className="block text-xs text-muted-foreground">
                Shows in
              </label>
              <Select
                value={s.showIn}
                disabled={disabled}
                onValueChange={(v) =>
                  onShowIn(COMPOSER_SUGGESTION_SHOW_IN.find((x) => x === v) ?? 'always')
                }
              >
                <SelectTrigger
                  id={`${id}-show-in`}
                  className="h-8 w-full"
                  data-testid="composer-suggestion-show-in"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {COMPOSER_SUGGESTION_SHOW_IN.map((v) => (
                    <SelectItem key={v} value={v} title={SHOW_IN[v].hint}>
                      {SHOW_IN[v].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onDelete}
            className="-ml-2 h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
            data-testid="composer-suggestion-remove"
          >
            <Trash2 className="size-3.5" />
            Delete
          </Button>
        </div>
      )}
    </div>
  )
}

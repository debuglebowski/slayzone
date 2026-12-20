import { useState, type ReactNode } from 'react'
import { cn, Dialog, DialogContent, DialogDescription, DialogTitle } from '@slayzone/ui'

/** One row of the dialog. */
export interface TaskFieldOption {
  id: string
  label: string
  /** Shown right, small caps: "current", a date. */
  hint?: string
  /** The field's value now (single pick). */
  current?: boolean
  /** On the task (tags). */
  checked?: boolean
  /** Its number key (1–9, 0); none: no key. */
  numberKey?: string
}

export interface TaskFieldDialogProps {
  open: boolean
  /** Closed: by Esc, outside, or a pick. */
  onClose: () => void
  icon: ReactNode
  /** The field's name: "Priority". */
  title: string
  /** The task's title, right of the field's name. */
  description: string
  placeholder: string
  /** The rows for what is typed (`text`): the caller filters, and reads a typed value. */
  options: (text: string) => TaskFieldOption[]
  /** A row picked (Enter, a click, its number key). Single pick: the dialog closes. */
  onPick: (id: string) => void
  /** Rows toggle (tags): Enter or a click toggles, Esc is done. */
  multi?: boolean
  /** Number keys pick only while nothing is typed; false: digits type (a date). */
  numberKeys?: boolean
  /** What the typed text says, beside the input ("Fri 18 Dec"); else why it says nothing. */
  preview?: (text: string) => string | null
  /** Below the input when nothing matches: what to try. */
  examples?: string
  testId: string
}

const ROW = 'flex w-full items-center gap-4 px-9 py-3.5 text-left font-mono text-[15px]'
const ROW_HINT = 'shrink-0 text-xs uppercase tracking-wide'

/**
 * Slay Mode's field dialogs (P X C # U): the task's priority, size, status, tags or due
 * date, after the Snooze dialog — type to filter (a date for Due), ↑/↓ and Enter, or a
 * row's number key; 0 clears. Tags toggle, several at once.
 */
export function TaskFieldDialog({
  open,
  onClose,
  icon,
  title,
  description,
  placeholder,
  options: optionsFor,
  onPick,
  multi = false,
  numberKeys = true,
  preview: previewFor,
  examples,
  testId
}: TaskFieldDialogProps): React.JSX.Element {
  const [text, setText] = useState('')
  // -1: the current value's row (else the first).
  const [selected, setSelected] = useState(-1)
  const options = optionsFor(text)
  const startAt = options.findIndex((o) => o.current)
  const active = Math.min(selected < 0 ? Math.max(0, startAt) : selected, options.length - 1)
  const preview = previewFor?.(text.trim()) ?? null

  const close = (): void => {
    setText('')
    setSelected(-1)
    onClose()
  }

  const pick = (option: TaskFieldOption | undefined): void => {
    if (!option) return
    onPick(option.id)
    if (!multi) close()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (options.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((active + step + options.length) % options.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(options[active])
    } else if (numberKeys && !text && /^[0-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey) {
      const option = options.find((o) => o.numberKey === e.key)
      if (!option) return
      e.preventDefault()
      pick(option)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        instant
        showCloseButton={false}
        style={{ maxWidth: 680 }}
        className="gap-0 overflow-hidden rounded-xl p-0 shadow-2xl"
        data-testid={testId}
      >
        <div className="mx-9 flex items-center gap-3 border-b border-border pt-6 pb-4">
          <span className="shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
          <DialogTitle className="shrink-0 text-[15px] font-normal">{title}</DialogTitle>
          <DialogDescription className="min-w-0 flex-1 truncate text-right text-xs">
            {description}
          </DialogDescription>
        </div>
        <div className="flex items-center gap-4 border-l-2 border-primary py-4 pr-9 pl-[34px]">
          <input
            autoFocus
            data-testid={`${testId}-input`}
            aria-label={title}
            placeholder={placeholder}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setSelected(0)
            }}
            onKeyDown={onKeyDown}
            className="min-w-0 flex-1 bg-transparent font-mono text-xl text-foreground outline-none placeholder:text-muted-foreground/60"
          />
          {preview && <span className="shrink-0 font-mono text-xs text-foreground">{preview}</span>}
        </div>
        {examples && text.trim() && options.length === 0 && (
          <p className="px-9 py-3.5 font-mono text-xs text-muted-foreground">Try: {examples}</p>
        )}
        <div
          role="listbox"
          aria-label={title}
          aria-multiselectable={multi || undefined}
          className="max-h-[50vh] overflow-y-auto pb-2"
        >
          {options.map((option, i) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={multi ? !!option.checked : i === active}
              data-testid={`${testId}-option-${option.id}`}
              onMouseMove={() => setSelected(i)}
              onClick={() => pick(option)}
              className={cn(
                ROW,
                i === active ? 'bg-accent text-foreground' : 'text-muted-foreground'
              )}
            >
              <span className="w-4 shrink-0 text-xs text-muted-foreground/70">
                {numberKeys && !text ? option.numberKey : null}
              </span>
              {multi && (
                <span
                  aria-hidden
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded-sm border text-[11px]',
                    option.checked
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border'
                  )}
                >
                  {option.checked ? '✓' : null}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {(option.hint || option.current) && (
                <span className={ROW_HINT}>{option.hint ?? 'current'}</span>
              )}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

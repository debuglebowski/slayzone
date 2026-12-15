import type { ReactNode } from 'react'
import {
  Button,
  cn,
  formatKeysForDisplay,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type ShortcutDefinition
} from '@slayzone/ui'

interface ShortcutRowProps {
  def: ShortcutDefinition
  /** The binding in force: the user's override, else the default. `null` = unbound. */
  effectiveKeys: string | null
  /** The dialog is capturing a combo for this row. */
  isRecordingThis: boolean
  onStartRecording: () => void
  onCancelRecording: () => void
  onClear: () => void
  /** Same-scope shortcut already holding the captured combo (swap pending). */
  conflictAction: ShortcutDefinition | null
  /** Other-scope shortcut that also answers the saved combo. */
  shadowAction: ShortcutDefinition | null
  onConfirmReassign: () => void
  onCancelConflict: () => void
  onDismissShadow: () => void
}

/** A tiny `✕` control; `muted` renders it as inert (still hoverable, for its tooltip). */
function CrossGlyph({ muted }: { muted?: boolean }): ReactNode {
  return (
    <span
      aria-hidden
      className={cn('text-[10px] leading-none', muted ? 'opacity-40' : 'opacity-70')}
    >
      ✕
    </span>
  )
}

const CROSS_BUTTON =
  'inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'

/** Right-hand side of the row: what the shortcut is bound to and how to change it. */
function BindingCell(props: ShortcutRowProps): ReactNode {
  const { def, effectiveKeys, isRecordingThis } = props
  const editable = def.customizable !== false

  if (isRecordingThis) {
    return (
      <div className="flex items-center gap-1">
        <span className="animate-pulse rounded-md border border-ring bg-accent px-2 py-0.5 text-xs text-accent-foreground">
          Press keys...
        </span>
        <button
          type="button"
          className={CROSS_BUTTON}
          aria-label="Cancel recording"
          onClick={props.onCancelRecording}
        >
          <CrossGlyph />
        </button>
      </div>
    )
  }

  const shown = formatKeysForDisplay(effectiveKeys)
  const binding =
    shown === null ? (
      <span
        className={cn(
          'rounded-md border border-dashed border-border px-2 py-0.5 text-xs italic text-muted-foreground/60',
          editable && 'cursor-pointer hover:border-ring hover:text-muted-foreground'
        )}
      >
        Unbound
      </span>
    ) : (
      <span
        className={cn(
          'rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground',
          editable && 'cursor-pointer hover:border-ring hover:text-foreground'
        )}
      >
        {shown}
      </span>
    )

  let removal: ReactNode = null
  if (shown !== null) {
    removal = editable ? (
      <button
        type="button"
        className={CROSS_BUTTON}
        aria-label={`Clear shortcut for ${def.label}`}
        title="Clear shortcut"
        onClick={props.onClear}
      >
        <CrossGlyph />
      </button>
    ) : (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex size-5 cursor-not-allowed items-center justify-center text-muted-foreground">
            <CrossGlyph muted />
          </span>
        </TooltipTrigger>
        <TooltipContent side="left">This shortcut cannot be removed</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <div className="flex items-center gap-1">
      {editable ? (
        <button
          type="button"
          className="inline-flex rounded-md"
          aria-label={`Set shortcut for ${def.label}`}
          onClick={props.onStartRecording}
        >
          {binding}
        </button>
      ) : (
        binding
      )}
      {removal}
    </div>
  )
}

/** One shortcut of the Keyboard Shortcuts dialog: label, binding, and any pending notice. */
export function ShortcutRow(props: ShortcutRowProps): ReactNode {
  const { def, conflictAction, shadowAction } = props

  let notice: ReactNode = null
  if (conflictAction) {
    notice = (
      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-xs">
        <p className="text-foreground">
          Already bound to <strong className="font-semibold">{conflictAction.label}</strong> — it
          will be swapped
        </p>
        <div className="flex shrink-0 gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            onClick={props.onCancelConflict}
          >
            Cancel
          </Button>
          <Button size="sm" className="h-6 px-2 text-xs" onClick={props.onConfirmReassign}>
            Reassign
          </Button>
        </div>
      </div>
    )
  } else if (shadowAction) {
    notice = (
      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md bg-surface-1 px-2.5 py-1.5 text-xs text-muted-foreground">
        <p>
          Also used by {shadowAction.label} ({shadowAction.group})
        </p>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 shrink-0 px-2 text-xs"
          onClick={props.onDismissShadow}
        >
          OK
        </Button>
      </div>
    )
  }

  return (
    <div className="py-1">
      <div className="flex min-h-7 items-center justify-between gap-4">
        <span className="text-sm">{def.label}</span>
        <BindingCell {...props} />
      </div>
      {notice}
    </div>
  )
}

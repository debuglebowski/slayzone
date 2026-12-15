import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  resolveShortcutKeys,
  shortcutDefinitions,
  useShortcutStore,
  type ShortcutDefinition
} from '@slayzone/ui'
import { ShortcutRow } from './ShortcutRow'
import type { KeyRecorderComponent } from './types'

interface ShortcutsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  keyRecorder: KeyRecorderComponent
  /** A focused editor shares conflict handling, but never offers a global reset. */
  subset?: { title: string; ids: readonly string[] }
}

/** Registry shortcuts bucketed by `group`, buckets in the order the registry first names them. */
const SECTIONS: ReadonlyArray<{ title: string; items: ShortcutDefinition[] }> = (() => {
  const byTitle = new Map<string, ShortcutDefinition[]>()
  for (const def of shortcutDefinitions) {
    const bucket = byTitle.get(def.group)
    if (bucket) bucket.push(def)
    else byTitle.set(def.group, [def])
  }
  return [...byTitle].map(([title, items]) => ({ title, items }))
})()

/**
 * Where the dialog's editing flow stands. Only one row is ever involved:
 * - `listening`: waiting for the user's combo
 * - `clash`: the combo is taken in the same scope; the user picks swap or abandon
 * - `overlap`: saved, but another scope also answers it (an informational note)
 */
type Flow =
  | { step: 'idle' }
  | { step: 'listening'; rowId: string }
  | { step: 'clash'; rowId: string; combo: string; holder: ShortcutDefinition }
  | { step: 'overlap'; rowId: string; other: ShortcutDefinition }

const IDLE: Flow = { step: 'idle' }

const definitionOf = (id: string): ShortcutDefinition | undefined =>
  shortcutDefinitions.find((d) => d.id === id)

/** The Keyboard Shortcuts dialog: browse every shortcut and rebind, clear or reset them. */
export function ShortcutsDialog({
  open,
  onOpenChange,
  keyRecorder: Recorder,
  subset
}: ShortcutsDialogProps): ReactNode {
  const overrides = useShortcutStore((s) => s.overrides)
  const [expanded, setExpanded] = useState<string | null>(SECTIONS[0]?.title ?? null)
  const [flow, setFlow] = useState<Flow>(IDLE)

  // Every transition goes through here so the store's recording flag (which mutes
  // all app shortcuts) always matches whether a combo is still being decided.
  const moveTo = (next: Flow): void => {
    setFlow(next)
    useShortcutStore.getState().setRecording(next.step === 'listening' || next.step === 'clash')
  }

  const onCapture = (combo: string): void => {
    if (flow.step !== 'listening') return
    const def = definitionOf(flow.rowId)
    if (!def) {
      moveTo(IDLE)
      return
    }
    const store = useShortcutStore.getState()
    const holder = store.findConflict(combo, def.scope)
    if (holder && holder.id !== def.id) {
      moveTo({ step: 'clash', rowId: def.id, combo, holder })
      return
    }
    void store.setOverride(def.id, combo)
    const other = store.findShadow(combo, def.scope)
    moveTo(other && other.id !== def.id ? { step: 'overlap', rowId: def.id, other } : IDLE)
  }

  const swapWithHolder = (): void => {
    if (flow.step !== 'clash') return
    const store = useShortcutStore.getState()
    // The holder inherits what the edited row had before (maybe nothing at all).
    const vacated = store.getKeys(flow.rowId)
    void store.batchSetOverrides({ [flow.rowId]: flow.combo, [flow.holder.id]: vacated })
    moveTo(IDLE)
  }

  // However the dialog goes away (its own close, the dialog store closing it, or the
  // sidebar unmounting), drop any half-done edit: a recording flag left set would
  // mute every app shortcut.
  useEffect(() => {
    if (!open) return
    return () => {
      setFlow(IDLE)
      useShortcutStore.getState().setRecording(false)
    }
  }, [open])

  const toggleSection = (title: string): void => {
    setExpanded((current) => (current === title ? null : title))
  }

  const rowFlow = (id: string): Flow => (flow.step !== 'idle' && flow.rowId === id ? flow : IDLE)

  const renderRow = (def: ShortcutDefinition) => {
    const mine = rowFlow(def.id)
    return (
      <ShortcutRow
        key={def.id}
        def={def}
        effectiveKeys={resolveShortcutKeys(overrides, def.id)}
        isRecordingThis={mine.step === 'listening'}
        onStartRecording={() => moveTo({ step: 'listening', rowId: def.id })}
        onCancelRecording={() => moveTo(IDLE)}
        onClear={() => void useShortcutStore.getState().setOverride(def.id, null)}
        conflictAction={mine.step === 'clash' ? mine.holder : null}
        shadowAction={mine.step === 'overlap' ? mine.other : null}
        onConfirmReassign={swapWithHolder}
        onCancelConflict={() => moveTo(IDLE)}
        onDismissShadow={() => moveTo(IDLE)}
      />
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col gap-3 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{subset?.title ?? 'Keyboard Shortcuts'}</DialogTitle>
          <DialogDescription className={subset ? undefined : 'sr-only'}>
            Select a binding to record a new key combination.
          </DialogDescription>
        </DialogHeader>

        <Recorder
          active={flow.step === 'listening'}
          onCapture={onCapture}
          onCancel={() => moveTo(IDLE)}
        />

        {/* The list spans the dialog's horizontal padding so its scrollbar (an overlay
            one on macOS) sits in that padding, not over the clear buttons at the
            right edge of each row. */}
        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6 [scrollbar-gutter:stable]">
          {subset
            ? shortcutDefinitions.filter((def) => subset.ids.includes(def.id)).map(renderRow)
            : SECTIONS.map((section) => {
                const isOpen = expanded === section.title
                return (
                  <section key={section.title} className="border-b border-border last:border-b-0">
                    <button
                      type="button"
                      data-state={isOpen ? 'open' : 'closed'}
                      aria-expanded={isOpen}
                      onClick={() => toggleSection(section.title)}
                      className="flex w-full items-center justify-between py-2.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase hover:text-foreground"
                    >
                      {section.title}
                      <ChevronRight
                        className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')}
                      />
                    </button>
                    {isOpen && <div className="pb-2">{section.items.map(renderRow)}</div>}
                  </section>
                )
              })}
        </div>

        {!subset && (
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void useShortcutStore.getState().resetAll()}
            >
              Reset to Defaults
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

import { useState } from 'react'
import type {
  LayoutDefinition,
  LayoutLeftovers,
  LayoutLeftoversPreference,
  PanelInstance,
  TaskLayout
} from '@slayzone/task-contracts'
import { layoutSwitchLeftovers } from '@slayzone/task-contracts'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  cn,
  useStableCallback
} from '@slayzone/ui'
import type { LucideIcon } from 'lucide-react'

/** A leftover as the dialog lists it. */
export interface LeftoverPanel {
  instanceId: string
  label: string
  icon: LucideIcon
  iconClassName?: string
  /** What it holds that closing loses ("Agent session", "Open pages"). */
  holds?: string
}

interface UseLayoutSwitchOptions {
  layout: TaskLayout
  definitions: readonly LayoutDefinition[]
  hasLiveState: (inst: PanelInstance) => boolean
  preference: LayoutLeftoversPreference
  /** Remember an answer ("Don't ask again"). */
  setPreference: (pref: LayoutLeftoversPreference) => void
  /** How the dialog shows an instance. */
  describe: (inst: PanelInstance) => LeftoverPanel
  /** Switch for real. */
  apply: (def: LayoutDefinition, leftovers: LayoutLeftovers) => void
}

/**
 * Switching layout (the Layout menu, ⌃⌥N, Revert): when the task has panels with live
 * state the new layout has no place for, asks whether to keep them as tabs or close
 * them — unless the user's preference already answers. Render `dialog`.
 */
export function useLayoutSwitch({
  layout,
  definitions,
  hasLiveState,
  preference,
  setPreference,
  describe,
  apply
}: UseLayoutSwitchOptions): {
  requestSwitch: (layoutId: string) => void
  dialog: React.JSX.Element
} {
  const [pending, setPending] = useState<{
    def: LayoutDefinition
    leftovers: LeftoverPanel[]
  } | null>(null)
  const [remember, setRemember] = useState(false)

  const requestSwitch = useStableCallback((layoutId: string) => {
    const def = definitions.find((d) => d.id === layoutId)
    if (!def) return
    const leftovers = layoutSwitchLeftovers(layout, def, hasLiveState)
    if (leftovers.length === 0 || preference !== 'ask') {
      apply(def, preference === 'close' ? 'close' : 'tabs')
      return
    }
    setRemember(false)
    setPending({ def, leftovers: leftovers.map(describe) })
  })

  const choose = (choice: LayoutLeftovers): void => {
    if (!pending) return
    if (remember) setPreference(choice)
    setPending(null)
    apply(pending.def, choice)
  }

  const count = pending?.leftovers.length ?? 0
  const dialog = (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) setPending(null)
      }}
    >
      <AlertDialogContent data-testid="layout-switch-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Switch to {pending?.def.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {pending?.def.name} has no place for {count === 1 ? 'this panel' : `${count} panels`}{' '}
            with live state.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-1">
          {pending?.leftovers.map((p) => (
            <li
              key={p.instanceId}
              data-testid={`layout-switch-leftover-${p.instanceId}`}
              className="flex items-center gap-2 rounded-md bg-surface-2 px-2.5 py-1.5 text-sm"
            >
              <p.icon className={cn('size-4 shrink-0', p.iconClassName)} />
              <span className="truncate">{p.label}</span>
              {p.holds && (
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{p.holds}</span>
              )}
            </li>
          ))}
        </ul>
        <AlertDialogFooter className="items-center sm:justify-between">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              data-testid="layout-switch-remember"
              checked={remember}
              onCheckedChange={(v) => setRemember(v === true)}
            />
            Don't ask again
          </label>
          <div className="flex gap-2">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              data-testid="layout-switch-close"
              onClick={() => choose('close')}
            >
              Close them
            </Button>
            <AlertDialogAction data-testid="layout-switch-keep" onClick={() => choose('tabs')}>
              Keep as tabs
            </AlertDialogAction>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { requestSwitch, dialog }
}

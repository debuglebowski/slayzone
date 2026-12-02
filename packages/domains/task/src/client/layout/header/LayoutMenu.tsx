import { CopyPlus, LayoutDashboard, Save, Settings2, Undo2 } from 'lucide-react'
import type { ResolvedLayoutDefinition } from '@slayzone/task-contracts'
import { shortcutPositionOf } from '@slayzone/task-contracts'
import {
  cn,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  formatKeysForDisplay,
  resolveShortcutKeys,
  useShortcutStore
} from '@slayzone/ui'
import { LayoutThumb } from '../../layouts/LayoutThumb'

/** The name the Layout entry shows: the applied definition's, else "Custom". */
export function currentLayoutName(current: ResolvedLayoutDefinition | null): string {
  return current?.name ?? 'Custom'
}

export interface LayoutMenuProps {
  /** Every layout, in display order; the menu lists the enabled ones. */
  layouts: readonly ResolvedLayoutDefinition[]
  /** The definition the task's layout was applied from (null: deleted or unknown). */
  current: ResolvedLayoutDefinition | null
  /** The task's layout differs from `current` (or has none): "Unsaved changes". */
  dirty: boolean
  onSelectLayout: (layoutId: string) => void
  /** Re-apply `current`. */
  onRevert: () => void
  /** Store the task's layout as `current`. */
  onSave: () => void
  /** Store the task's layout as a new layout. */
  onSaveAs: () => void
  onManage: () => void
}

/**
 * The task menu's "Layout ›" entry (docs/plans/panel-model.md step 10). The trigger
 * names the current layout (• while changed). The submenu: an "Unsaved changes" card
 * (Save to “X” / Save as new layout… / Revert) while the task's layout differs from its
 * definition, the enabled layouts (thumbnail, name, "· edited" for a changed built-in,
 * ⌃⌥N) with the current one marked, and Manage layouts… at the bottom.
 */
export function LayoutSubmenu({
  layouts,
  current,
  dirty,
  onSelectLayout,
  onRevert,
  onSave,
  onSaveAs,
  onManage
}: LayoutMenuProps): React.JSX.Element {
  const overrides = useShortcutStore((s) => s.overrides)
  const name = currentLayoutName(current)
  const enabled = layouts.filter((l) => l.enabled)
  const shortcutOf = (id: string): string | null => {
    const n = shortcutPositionOf(layouts, id)
    if (n === null) return null
    const keys = resolveShortcutKeys(overrides, `switch-layout-${n}`)
    return keys ? formatKeysForDisplay(keys) : null
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="task-menu-layout">
        <LayoutDashboard className="size-4" />
        <span>Layout</span>
        <span
          data-testid="layout-menu-current"
          className="max-w-32 truncate text-xs text-muted-foreground"
        >
          {name}
          {dirty && <span className="text-warning"> •</span>}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          data-testid="layout-menu-content"
          className="w-max min-w-60 max-w-80"
        >
          {dirty && (
            <div
              role="group"
              aria-label="Unsaved changes"
              data-testid="layout-unsaved"
              className="col-span-full mx-0.5 mt-0.5 mb-1.5 grid grid-cols-subgrid rounded-lg border border-warning/30 bg-surface-1 p-1"
            >
              <div className="col-span-full flex items-center gap-2 px-1.5 pt-1 pb-1.5 text-xs font-medium">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
                Unsaved changes
              </div>
              {current && (
                <DropdownMenuItem data-testid="layout-save" onSelect={onSave}>
                  <Save className="size-4" />
                  <span className="truncate">Save to “{current.name}”</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem data-testid="layout-save-as" onSelect={onSaveAs}>
                <CopyPlus className="size-4" />
                <span>Save as new layout…</span>
              </DropdownMenuItem>
              {current && (
                <DropdownMenuItem
                  data-testid="layout-revert"
                  title={`Go back to “${current.name}”`}
                  onSelect={onRevert}
                >
                  <Undo2 className="size-4" />
                  <span>Revert</span>
                </DropdownMenuItem>
              )}
            </div>
          )}
          {enabled.map((def) => {
            const isCurrent = def.id === current?.id
            const shortcut = shortcutOf(def.id)
            return (
              <DropdownMenuItem
                key={def.id}
                data-testid={`layout-option-${def.id}`}
                data-current={isCurrent ? 'true' : undefined}
                className={cn(isCurrent && 'bg-accent/50')}
                onSelect={() => onSelectLayout(def.id)}
              >
                <LayoutThumb tree={def} active={isCurrent} />
                <span className="truncate">
                  {def.name}
                  {def.edited && <span className="text-muted-foreground"> · edited</span>}
                  {isCurrent && dirty && <span className="text-warning"> •</span>}
                </span>
                {shortcut && (
                  <span className="ml-4 text-[10px] text-muted-foreground tabular-nums">
                    {shortcut}
                  </span>
                )}
              </DropdownMenuItem>
            )
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="layout-manage" onSelect={onManage}>
            <Settings2 className="size-4" />
            <span>Manage layouts…</span>
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  )
}

import { useState } from 'react'
import { Copy, Eye, EyeOff, RotateCcw, Trash2 } from 'lucide-react'
import { Button, cn, Input } from '@slayzone/ui'
import {
  isSpaceEdited,
  SPACE_ICONS,
  useTabStore,
  visibleSpaces,
  type Space
} from '@slayzone/tabs-state'
import { SpaceSlayModeSettings } from '@slayzone/task/client'
import { Line } from './fields'
import { SPACE_ICON } from './space-icons'

/**
 * A space's own settings (the builder's popover on its name): name, icon, whether the
 * switcher shows it, what Slay Mode takes in it, Duplicate, Delete, and Reset for an edited built-in. (Its separator
 * in the switcher: the studio's gap after its artboard, `SpaceGap`.)
 */
export function SpaceSettings({ space }: { space: Space }): React.JSX.Element {
  const st = useTabStore.getState
  const count = useTabStore((s) => s.spaces.length)
  const lastVisible = useTabStore((s) => visibleSpaces(s.spaces).length <= 1)
  // While typing, the field shows what was typed (a name may be blank for a moment);
  // otherwise the space's name (an undo may change it).
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="space-y-4" data-testid="space-settings">
      <div>
        <div className="text-sm font-semibold">{space.name}</div>
        <div className="text-xs text-muted-foreground">
          Space · {space.blocks.length} {space.blocks.length === 1 ? 'block' : 'blocks'}
          {space.hidden && ' · hidden'}
        </div>
      </div>
      <Line label="Name">
        <Input
          aria-label="Space name"
          value={draft ?? space.name}
          onFocus={() => setDraft(space.name)}
          onChange={(e) => {
            setDraft(e.target.value)
            st().renameSpace(space.id, e.target.value)
          }}
          onBlur={() => setDraft(null)}
          className="h-7 w-48 text-xs"
        />
      </Line>
      <div className="space-y-1.5">
        <div className="text-sm">Icon</div>
        <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1">
          {SPACE_ICONS.map((icon) => {
            const Icon = SPACE_ICON[icon]
            const on = space.icon === icon
            return (
              <button
                key={icon}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={icon}
                onClick={() => st().setSpaceIcon(space.id, icon)}
                className={cn(
                  'inline-flex size-7 items-center justify-center rounded-md border transition-colors',
                  on
                    ? 'border-border bg-accent text-foreground'
                    : 'border-transparent bg-input/30 text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="size-3.5" />
              </button>
            )
          })}
        </div>
      </div>
      <SpaceSlayModeSettings space={space} />
      <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
        <Button
          size="sm"
          variant="ghost"
          disabled={!space.hidden && lastVisible}
          onClick={() => st().setSpaceHidden(space.id, !space.hidden)}
          title={space.hidden ? 'Show in the switcher' : 'Hide from the switcher'}
        >
          {space.hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          {space.hidden ? 'Show' : 'Hide'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => st().duplicateSpace(space.id)}>
          <Copy className="size-4" />
          Duplicate
        </Button>
        {isSpaceEdited(space) && (
          <Button size="sm" variant="ghost" onClick={() => st().resetSpaceToDefault(space.id)}>
            <RotateCcw className="size-4" />
            Reset to default
          </Button>
        )}
        <span className="flex-1" />
        <Button
          size="sm"
          variant="ghost"
          disabled={count <= 1}
          className="text-destructive hover:text-destructive"
          onClick={() => st().deleteSpace(space.id)}
        >
          <Trash2 className="size-4" />
          Delete
        </Button>
      </div>
    </div>
  )
}

import { Minus, Plus } from 'lucide-react'
import { Button } from './button'
import { cn } from './utils'

/**
 * `[−] 110% [+]`: zoom out, the zoom (click resets it), zoom in. The owner keeps the
 * zoom ladder: it says where a step goes and where the ends are.
 */
export function ZoomStepper({
  zoom,
  onZoomOut,
  onZoomIn,
  onReset,
  canZoomOut,
  canZoomIn,
  label,
  noun,
  testId,
  subtle = false,
  className
}: {
  /** The zoom, percent. */
  zoom: number
  onZoomOut: () => void
  onZoomIn: () => void
  onReset: () => void
  canZoomOut: boolean
  canZoomIn: boolean
  /** The group's accessible name, e.g. "Artifact zoom". */
  label: string
  /** What the buttons change, in their names: "Zoom in", "Display zoom in". */
  noun: string
  testId: string
  /** No border or fill until hovered: for a control that sits on the content. */
  subtle?: boolean
  /** The group's own classes (a shorter `h-6` inside a menu row). */
  className?: string
}): React.JSX.Element {
  const segmentClass = cn(
    'h-full rounded-none border-0 p-0 shadow-none active:scale-100 disabled:opacity-100 disabled:text-muted-foreground',
    subtle &&
      'bg-transparent dark:bg-transparent text-muted-foreground hover:text-foreground disabled:text-muted-foreground/40'
  )
  return (
    <div
      className={cn(
        'inline-flex shrink-0 items-center overflow-hidden rounded-md',
        subtle ? 'h-4' : 'h-7 border shadow-xs dark:border-input',
        className
      )}
      data-testid={testId}
      role="group"
      aria-label={label}
    >
      <Button
        type="button"
        variant="outline"
        size="icon"
        className={cn(segmentClass, subtle ? 'w-4' : 'w-6')}
        onClick={onZoomOut}
        disabled={!canZoomOut}
        title={noun + ' out'}
        aria-label={noun + ' out'}
        data-testid={testId + '-out'}
      >
        <Minus className={subtle ? 'size-2.5' : 'size-3'} />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(
          segmentClass,
          'px-1 tabular-nums',
          subtle ? 'min-w-7 text-[9px]' : 'min-w-11 text-[11px]'
        )}
        onClick={onReset}
        title={'Reset ' + noun.toLowerCase()}
        aria-label={'Reset ' + noun.toLowerCase()}
        data-testid={testId + '-value'}
      >
        {zoom}%
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className={cn(segmentClass, subtle ? 'w-4' : 'w-6')}
        onClick={onZoomIn}
        disabled={!canZoomIn}
        title={noun + ' in'}
        aria-label={noun + ' in'}
        data-testid={testId + '-in'}
      >
        <Plus className={subtle ? 'size-2.5' : 'size-3'} />
      </Button>
    </div>
  )
}

import { ZoomStepper as UiZoomStepper } from '@slayzone/ui'
import { DEFAULT_ZOOM_PCT, stepZoom, ZOOM_STEPS } from '@slayzone/task-contracts'

/** `[−] 110% [+]` on the zoom ladder; the readout resets to 100%. */
export function ZoomStepper({
  zoom,
  onZoom,
  label,
  noun,
  testId,
  subtle = false
}: {
  zoom: number
  onZoom: (zoom: number) => void
  /** The group's accessible name, e.g. "Artifact zoom". */
  label: string
  /** What the buttons change, in their names: "Zoom in", "Display zoom in". */
  noun: string
  testId: string
  /** No border or fill until hovered: for a control that sits on the content. */
  subtle?: boolean
}) {
  return (
    <UiZoomStepper
      zoom={zoom}
      onZoomOut={() => onZoom(stepZoom(zoom, -1))}
      onZoomIn={() => onZoom(stepZoom(zoom, 1))}
      onReset={() => onZoom(DEFAULT_ZOOM_PCT)}
      canZoomOut={zoom > ZOOM_STEPS[0]}
      canZoomIn={zoom < ZOOM_STEPS[ZOOM_STEPS.length - 1]}
      label={label}
      noun={noun}
      testId={testId}
      subtle={subtle}
    />
  )
}

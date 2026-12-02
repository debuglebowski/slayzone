import { PanelFrame as LayoutPanelFrame, type PanelFrameProps } from '../layout/PanelFrame'
import type { PanelKind } from './registry'

export { PanelCellContext, PanelSplitContext, PanelStripContext } from '../layout/PanelFrame'

/** The layout engine's panel frame, its `kind` narrowed to the task's kinds. */
export const PanelFrame: (props: PanelFrameProps & { kind: PanelKind }) => React.JSX.Element =
  LayoutPanelFrame

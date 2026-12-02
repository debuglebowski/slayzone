import { useState } from 'react'
import { webPageLabel, webPageUrlOf } from '@slayzone/task-contracts'
import { WebPanelView } from '../WebPanelView'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import { WebPageUrlDialog, WebPageUrlPrompt } from '../panels/kinds/WebPageUrl'
import { useViewContext } from './ViewContext'

/** Navigation inside a web page is not kept: it always opens its URL. */
const ignoreUrlChange = (): void => {
  // a web page always opens its own URL
}

/**
 * A web page in a view (docs/plans/spaces-and-views.md, phase 2), like a task's Web page
 * panel. Its browser view is keyed by the view (`view:<id>`), not a task.
 */
export function ViewWebPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const { isActive, canEdit, panels } = useLayoutHost()
  const { viewId, isResizing } = useViewContext()
  const [editing, setEditing] = useState(false)
  const url = webPageUrlOf(instance)
  const label = instance.name ?? (url ? webPageLabel(url) : 'Web page')
  const setUrl = (next: string): void => panels.updateInstanceSettings(panelId, { url: next })
  return (
    <PanelFrame
      kind="web"
      panelId={panelId}
      label={label}
      testId="view-web-panel"
      className="overflow-hidden"
    >
      {url ? (
        <WebPanelView
          key={url}
          taskId={`view:${viewId}`}
          panelId={panelId}
          url={url}
          baseUrl={url}
          name={label}
          onUrlChange={ignoreUrlChange}
          onEditUrl={canEdit ? () => setEditing(true) : undefined}
          isResizing={isResizing}
          isActive={isActive}
        />
      ) : (
        <WebPageUrlPrompt canEdit={canEdit} onSubmit={setUrl} />
      )}
      <WebPageUrlDialog
        open={editing}
        url={url ?? ''}
        onOpenChange={setEditing}
        onSubmit={setUrl}
      />
    </PanelFrame>
  )
}

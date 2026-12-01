import { use, useState, type ReactNode } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  PanelMenuContext,
  useShortcutDisplay,
  type PanelMenuChoice,
  type PanelMenuModel
} from '@slayzone/ui'
import { LayoutActionsContext } from '../layout/LayoutContext'
import { newPanelSections, type NewPanelChoice } from '../layout/header/NewPanelMenu'
import { panelTabMeta } from '../layout/panelTabMeta'
import { PANEL_KINDS } from './registry'
import { useTaskPageContext } from './TaskPageContext'

/** A picker choice for the ⋯ menu, keyed back to the Add panel choice it adds. */
function toMenuChoice(c: NewPanelChoice, byKey: Map<string, NewPanelChoice>): PanelMenuChoice {
  byKey.set(c.key, c)
  return {
    key: c.key,
    label: c.label,
    icon: c.icon,
    iconClassName: PANEL_KINDS[c.kind].iconClassName,
    ...(c.submenu
      ? {
          submenu: {
            all: toMenuChoice(c.submenu.all, byKey),
            picks: c.submenu.picks.map((p) => toMenuChoice(p, byKey))
          }
        }
      : {})
  }
}

/**
 * The panel's ⋯ menu model (PanelMenuContext) for its header: Split beside ▸ and New
 * tab ▸ (the Add panel picker), Rename panel, Hide panel, Close panel. Only where the
 * layout may change (not in the explode-mode cell, not for a View member).
 */
export function PanelMenuProvider({
  panelId,
  enabled,
  children
}: {
  panelId: string
  /** False: no menu (the explode-mode cell, a chrome-less pane). */
  enabled: boolean
  children: ReactNode
}): React.JSX.Element {
  const actions = use(LayoutActionsContext)
  const { panels, web, settings } = useTaskPageContext()
  const [renaming, setRenaming] = useState(false)
  const closeShortcut = useShortcutDisplay('close-tab')
  // Same tree either way (a provider whose value may be null): the panel never
  // remounts when its rights change.
  const allowed = enabled && !!actions && panels.canAddPanels

  const byKey = new Map<string, NewPanelChoice>()
  const sections = newPanelSections(panels.newPanelChoices).map((s) => ({
    label: s.label,
    choices: s.choices.map((c) => toMenuChoice(c, byKey))
  }))
  const add = (choice: PanelMenuChoice, split: boolean): void => {
    const c = byKey.get(choice.key)
    if (c) panels.addPanel(c.kind, panelId, c.settings, { split })
  }
  const model: PanelMenuModel | null =
    actions && allowed
      ? {
          sections,
          splitBeside: (choice) => add(choice, true),
          addTab: (choice) => add(choice, false),
          rename: () => setRenaming(true),
          hide: () => actions.hideTab(panelId),
          close: () => actions.requestCloseTab(panelId),
          closeShortcut
        }
      : null
  const instance = panels.instanceOf(panelId)
  const meta = instance ? panelTabMeta(instance, web.enabledWebPanels, settings.artifacts) : null
  return (
    <PanelMenuContext value={model}>
      {children}
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent className="max-w-sm" data-testid="rename-panel-dialog">
          <DialogHeader>
            <DialogTitle>Rename panel</DialogTitle>
          </DialogHeader>
          {renaming && (
            <form
              className="contents"
              onSubmit={(e) => {
                e.preventDefault()
                const value = new FormData(e.currentTarget).get('name')
                actions?.renameTab(panelId, typeof value === 'string' ? value : '')
                setRenaming(false)
              }}
            >
              <Input
                name="name"
                aria-label="Panel name"
                autoFocus
                defaultValue={instance?.name ?? ''}
                placeholder={meta?.label}
              />
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
                  Cancel
                </Button>
                <Button type="submit">Save</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </PanelMenuContext>
  )
}

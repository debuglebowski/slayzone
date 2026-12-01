import { useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Expand, Settings2 } from 'lucide-react'
import { SETTINGS_CARD_LABELS, type SettingsCardId } from '@slayzone/task-contracts'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { useSharedCardHeights } from '../../useSharedCardHeights'
import { SETTINGS_CARD_ICONS } from '../registry'
import { PanelFrame } from '../PanelFrame'
import { PanelHeaderTitle } from '../PanelHeaderTitle'
import { useTaskPageContext } from '../TaskPageContext'
import {
  ArtifactsList,
  DescriptionEditor,
  DetailsBody,
  SubtasksList,
  useSubtaskProgress
} from './taskSections'

/**
 * A Settings panel of its own cards (`settings.settingsCards`): one card fills the
 * panel under a header named after it; several stack as collapsible cards that
 * share the height, as in Settings itself. The cards' bodies are Settings' own
 * (./taskSections). The whole of Settings is SettingsKind.
 */

/** What a card's header shows besides its name: Description's fullscreen, the subtask progress, the artifact count. */
function CardAside({ card }: { card: SettingsCardId }): React.JSX.Element | null {
  const { settings } = useTaskPageContext()
  const progress = useSubtaskProgress()
  if (card === 'description')
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            type="button"
            variant="ghost"
            aria-label="Fullscreen"
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => settings.setDescriptionFullscreen(true)}
          >
            <Expand size={12} />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent>Fullscreen</TooltipContent>
      </Tooltip>
    )
  if (card === 'subtasks' && progress)
    return <span className="text-[10px] text-muted-foreground/60">{progress}</span>
  if (card === 'artifacts' && settings.artifacts.length > 0)
    return <span className="text-[10px] text-muted-foreground/60">{settings.artifacts.length}</span>
  return null
}

/** A card's body, as it fills a panel or a collapsible card. */
function CardBody({ card, alone }: { card: SettingsCardId; alone: boolean }): React.JSX.Element {
  switch (card) {
    case 'description':
      return (
        <div
          className={
            alone ? 'flex-1 min-h-0 flex flex-col overflow-y-auto' : 'flex flex-col min-h-0 flex-1'
          }
        >
          <DescriptionEditor testId={alone ? 'task-description-panel-editor' : undefined} />
        </div>
      )
    case 'subtasks':
      return (
        <div className="flex-1 min-h-0 flex flex-col p-2">
          <SubtasksList />
        </div>
      )
    case 'artifacts':
      return (
        <div className="flex-1 min-h-0 flex flex-col p-2">
          <ArtifactsList />
        </div>
      )
    case 'details':
      return (
        <div
          data-card-scroll
          className={
            alone ? 'flex-1 min-h-0 overflow-y-auto p-3' : 'flex-1 min-h-0 overflow-y-auto p-2.5'
          }
        >
          <DetailsBody />
        </div>
      )
  }
}

/** The panel's header: its card's (or cards') name, and the Cards menu. */
function CardsHeader({
  icon: Icon,
  label,
  children
}: {
  icon: typeof Settings2
  label: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    // h-10 matches the other panels' tab bars.
    <div
      data-panel-header
      className="shrink-0 flex items-center h-10 px-3 has-[[data-tabstrip]]:pl-2 gap-1.5 border-b border-border text-xs font-medium text-muted-foreground"
    >
      <PanelHeaderTitle>
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </PanelHeaderTitle>
      <div className="ml-auto flex items-center gap-0.5">{children}</div>
    </div>
  )
}

/** One card on its own: it fills the panel. */
export function SettingsCardPanel({
  panelId,
  card,
  menu
}: {
  panelId: string
  card: SettingsCardId
  /** The Cards menu (absent: this panel's cards cannot change here). */
  menu?: ReactNode
}): React.JSX.Element {
  return (
    <PanelFrame
      kind="settings"
      panelId={panelId}
      testId={`task-${card}-panel`}
      className="overflow-hidden flex flex-col"
    >
      <CardsHeader icon={SETTINGS_CARD_ICONS[card]} label={SETTINGS_CARD_LABELS[card]}>
        <CardAside card={card} />
        {menu}
      </CardsHeader>
      <CardBody card={card} alone />
    </PanelFrame>
  )
}

/** Several cards: collapsible, sharing the panel's height like Settings' own cards. */
export function SettingsCardsPanel({
  panelId,
  cards,
  menu
}: {
  panelId: string
  cards: readonly SettingsCardId[]
  menu?: ReactNode
}): React.JSX.Element {
  const gridRef = useRef<HTMLDivElement>(null)
  // This panel's own: open by default (Settings' open state is the full panel's).
  const [closed, setClosed] = useState<ReadonlySet<SettingsCardId>>(new Set())
  useSharedCardHeights(gridRef, [cards.join(' '), [...closed].join(' ')])
  return (
    <PanelFrame
      kind="settings"
      panelId={panelId}
      testId="task-settings-cards-panel"
      className="overflow-hidden flex flex-col"
    >
      <CardsHeader icon={Settings2} label={cards.map((c) => SETTINGS_CARD_LABELS[c]).join(' + ')}>
        {menu}
      </CardsHeader>
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col">
        <div ref={gridRef} className="flex-1 min-h-0 overflow-hidden grid gap-4 content-start">
          {cards.map((card) => {
            const open = !closed.has(card)
            return (
              <Collapsible
                key={card}
                data-testid={`settings-${card}-card`}
                data-card
                data-card-open={open}
                open={open}
                onOpenChange={(next) =>
                  setClosed((prev) => {
                    const out = new Set(prev)
                    if (next) out.delete(card)
                    else out.add(card)
                    return out
                  })
                }
                className="rounded-md border border-border overflow-hidden flex flex-col min-h-0"
              >
                <div
                  className="shrink-0 flex w-full items-center gap-1.5 bg-muted/50 px-2.5 py-1.5 min-h-8 text-xs font-medium text-muted-foreground data-[open=true]:border-b border-border"
                  data-open={open}
                >
                  <CollapsibleTrigger className="flex flex-1 items-center gap-1.5 hover:text-foreground transition-colors [&[data-state=open]>svg:first-child]:rotate-90">
                    <ChevronRight className="size-3 transition-transform" />
                    {SETTINGS_CARD_LABELS[card]}
                  </CollapsibleTrigger>
                  <CardAside card={card} />
                </div>
                <CollapsibleContent className="flex flex-col flex-1 min-h-0">
                  <CardBody card={card} alone={false} />
                </CollapsibleContent>
              </Collapsible>
            )
          })}
        </div>
      </div>
    </PanelFrame>
  )
}

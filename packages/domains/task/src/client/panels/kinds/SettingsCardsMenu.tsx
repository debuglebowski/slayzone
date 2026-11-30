import { LayoutList } from 'lucide-react'
import { SETTINGS_CARD_LABELS, SETTINGS_CARDS, type SettingsCardId } from '@slayzone/task-contracts'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'

/**
 * Which cards this Settings panel shows (each Settings panel its own pick: e.g. one
 * the description, another the subtasks). "All of Settings" is the whole panel.
 */
export function SettingsCardsMenu({
  cards,
  onCardsChange
}: {
  /** The panel's own pick, or null: all of Settings. */
  cards: readonly SettingsCardId[] | null
  onCardsChange: (cards: SettingsCardId[] | null) => void
}): React.JSX.Element {
  const picked = cards ?? SETTINGS_CARDS
  const toggle = (card: SettingsCardId, on: boolean): void => {
    const next = SETTINGS_CARDS.filter((c) => (c === card ? on : picked.includes(c)))
    if (next.length === 0) return
    onCardsChange(next.length === SETTINGS_CARDS.length ? null : next)
  }
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Panel cards"
              data-testid="settings-cards-menu"
              className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
            >
              <LayoutList className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Cards in this panel</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/60">
          Cards in this panel
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={cards === null}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(on) => on && onCardsChange(null)}
        >
          All of Settings
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {SETTINGS_CARDS.map((card) => {
          const on = cards !== null && picked.includes(card)
          return (
            <DropdownMenuCheckboxItem
              key={card}
              checked={on}
              // The last picked card stays: a panel shows at least one.
              disabled={on && picked.length === 1}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(next) =>
                cards === null ? onCardsChange([card]) : toggle(card, next === true)
              }
            >
              {SETTINGS_CARD_LABELS[card]}
            </DropdownMenuCheckboxItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

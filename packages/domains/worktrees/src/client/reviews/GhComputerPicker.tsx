/**
 * "via golden-comet ▾" in the review inbox's sync bar: which computer's gh reads GitHub
 * on one hub — automatic (the default, else another that can) or the one the user
 * chose. When automatic passed a computer over, it says which and why. A hub before
 * the `reviews-gh-computer` feature shows the plain name, as before.
 *
 * @module worktrees/client/reviews/GhComputerPicker
 */
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@slayzone/ui'
import { ghComputerChoices, ghFallbackNote } from './gh-computer-choice'
import { getClientForHub, useTRPCClient } from './trpc'
import type { ReviewGhComputer } from './useReviewPrs'

export function GhComputerPicker({
  computer,
  hubLabel,
  onChanged
}: {
  computer: ReviewGhComputer
  /** Several hubs answered: which one this is. */
  hubLabel: string | null
  /** The choice changed: ask GitHub again. */
  onChanged: () => void
}): React.JSX.Element {
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const hubClient = getClientForHub(computer.hubId, client)
  const key = ['reviews', 'ghComputers', computer.hubId] as const
  // `fallbackFrom` undefined: a hub before 0.48 — no choice to offer.
  const known = computer.fallbackFrom !== undefined
  const choices = useQuery({
    queryKey: key,
    queryFn: async () =>
      (await hubFeatureOrThrow(hubClient as never, 'reviews-gh-computer'))
        ? hubClient.reviews.ghComputers.query()
        : null,
    enabled: known && open,
    staleTime: 0
  })
  const note = ghFallbackNote(computer.fallbackFrom)
  const label = `${hubLabel ? `${hubLabel}: ` : ''}via ${computer.name}`

  const choose = (value: string): void => {
    void hubClient.reviews.setGhComputer
      .mutate({ computerId: value === 'auto' ? null : value })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: key })
        onChanged()
      })
  }

  return (
    <span className="flex min-w-0 items-center gap-1" data-testid="prs-gh-computer">
      {known ? (
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger
            className="flex min-w-0 items-center gap-0.5 rounded hover:text-foreground"
            title="Which computer's GitHub CLI reads your pull requests"
            data-testid="prs-gh-computer-trigger"
          >
            <span className="truncate">{label}</span>
            <ChevronDown className="size-3 shrink-0" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Read GitHub with
            </DropdownMenuLabel>
            {choices.data ? (
              <DropdownMenuRadioGroup
                value={ghComputerChoices(choices.data).value}
                onValueChange={choose}
              >
                {ghComputerChoices(choices.data).items.map((item) => (
                  <DropdownMenuRadioItem
                    key={item.value}
                    value={item.value}
                    data-testid={`prs-gh-computer-${item.value}`}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.detail && (
                      <span className="ml-auto pl-3 text-xs text-muted-foreground">
                        {item.detail}
                      </span>
                    )}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            ) : (
              <div className="px-2 py-1.5 text-xs text-muted-foreground">
                {choices.data === null
                  ? 'Update this hub to choose'
                  : choices.isError
                    ? 'Could not load the computers'
                    : 'Loading…'}
              </div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="truncate">{label}</span>
      )}
      {note && (
        <span
          className="truncate text-muted-foreground"
          title={note}
          data-testid="prs-gh-computer-note"
        >
          ({note})
        </span>
      )}
    </span>
  )
}

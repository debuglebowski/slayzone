import { z } from 'zod'
import { router, publicProcedure, type TrpcContext } from '@slayzone/trpc-server'
import { SettingsService } from '@slayzone/settings-core/server'
import { REVIEWS_GH_COMPUTER_SETTING } from '../shared/review-prs'
import { searchReviewPrs } from './review-prs-gh'
import { readProjectRepos, readReviewTaskLinks } from './review-links'
import { ghAccountCandidates } from './gh-cli'
import {
  pickGhAccountComputer,
  type GhAccountCandidate,
  type GhFallbackFrom
} from './review-gh-computer'

/** The caller's settings (per user with login; the hub's own rows without). */
const settingsOf = (ctx: TrpcContext) =>
  SettingsService.forDatabase(ctx.db).forUser(ctx.principal?.userId ?? null)

/** The computer the caller chose for GitHub; null: automatic. */
async function readGhChoice(ctx: TrpcContext): Promise<string | null> {
  return (await settingsOf(ctx).get(REVIEWS_GH_COMPUTER_SETTING)) || null
}

/** `reviews.ghComputers`: the picker's choices. */
export interface ReviewGhComputers {
  /** The caller's connected computers, the default flagged, each with its gh state. */
  computers: GhAccountCandidate[]
  /** The computer the user chose (it may be offline: not among `computers`); null: automatic. */
  chosenId: string | null
  /** What automatic picks now, and what it passed over; null: none can answer. */
  automatic: { id: string; name: string; fallbackFrom: GhFallbackFrom | null } | null
}

/**
 * `reviews.*`: the review inbox's data (review-inbox plan, phase 1; hub feature
 * `reviews`). Account-level, not a checkout's: none of these names a task or project.
 *
 * - `list`: my PRs across GitHub — asked of me, mine, merged today — from the gh of the
 *   computer the user chose for GitHub, else their DEFAULT computer, else another of
 *   theirs that can answer (no path scope; it runs in that computer's home folder).
 *   Cached per computer for 60 s; `force` asks GitHub anew. No computer connected:
 *   `NO_COMPUTER_CONNECTED` ("Connect a computer…"). Answers which computer it was,
 *   and which it passed over.
 * - `ghComputers` / `setGhComputer` (hub feature `reviews-gh-computer`): the caller's
 *   computers for it, and their choice (`reviews_gh_computer_id`, per user).
 * - `projectRepos`: each project of this hub with its GitHub `owner/name` (from its
 *   origin remote on its computer), for mapping a PR's repo to a project.
 * - `taskLinks`: open tasks of this hub that may own a PR (a linked `pr_url`, or a
 *   worktree whose branch may be a PR's head), for mapping a PR to its task.
 */
export const reviewsRouter = router({
  list: publicProcedure
    .input(
      z
        .object({
          /** Skip the 60 s cache (the panel's ↻). */
          force: z.boolean().optional(),
          /** Only reviews asked of me by name (`user-review-requested:@me`), no team ones. */
          onlyDirect: z.boolean().optional()
        })
        .optional()
    )
    .query(async ({ ctx, input }) =>
      searchReviewPrs({
        force: input?.force === true,
        onlyDirect: input?.onlyDirect === true,
        chosenComputerId: await readGhChoice(ctx)
      })
    ),
  ghComputers: publicProcedure.query(async ({ ctx }): Promise<ReviewGhComputers> => {
    const computers = await ghAccountCandidates()
    let automatic: ReviewGhComputers['automatic'] = null
    try {
      const pick = pickGhAccountComputer(computers, null)
      if (pick)
        automatic = {
          id: pick.computer.id,
          name: pick.computer.name,
          fallbackFrom: pick.fallbackFrom
        }
    } catch {
      // None can answer: automatic has nothing to offer (each one's state says why).
    }
    return { computers, chosenId: await readGhChoice(ctx), automatic }
  }),
  setGhComputer: publicProcedure
    .input(z.object({ computerId: z.string().min(1).max(200).nullable() }))
    .mutation(async ({ ctx, input }) => {
      await settingsOf(ctx).set(REVIEWS_GH_COMPUTER_SETTING, input.computerId ?? '')
    }),
  projectRepos: publicProcedure.query(({ ctx }) => readProjectRepos(ctx.db)),
  taskLinks: publicProcedure.query(({ ctx }) =>
    readReviewTaskLinks(ctx.db, ctx.principal?.userId ?? null)
  )
})

export type ReviewsRouter = typeof reviewsRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `reviews`). */
export type ReviewsMounts = { reviews: ReviewsRouter }

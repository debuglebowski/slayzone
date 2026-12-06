import { z } from 'zod'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { searchReviewPrs } from './review-prs-gh'
import { readProjectRepos, readReviewTaskLinks } from './review-links'

/**
 * `reviews.*`: the review inbox's data (review-inbox plan, phase 1; hub feature
 * `reviews`). Account-level, not a checkout's: none of these names a task or project.
 *
 * - `list`: my PRs across GitHub — asked of me, mine, merged today — from the gh of the
 *   caller's DEFAULT computer (no path scope; it runs in that computer's home folder).
 *   Cached per computer for 60 s; `force` asks GitHub anew. No computer connected:
 *   `NO_COMPUTER_CONNECTED` ("Connect a computer…"). Answers which computer it was.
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
    .query(({ input }) =>
      searchReviewPrs({ force: input?.force === true, onlyDirect: input?.onlyDirect === true })
    ),
  projectRepos: publicProcedure.query(({ ctx }) => readProjectRepos(ctx.db)),
  taskLinks: publicProcedure.query(({ ctx }) =>
    readReviewTaskLinks(ctx.db, ctx.principal?.userId ?? null)
  )
})

export type ReviewsRouter = typeof reviewsRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `reviews`). */
export type ReviewsMounts = { reviews: ReviewsRouter }

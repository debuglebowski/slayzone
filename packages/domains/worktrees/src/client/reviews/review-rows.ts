/**
 * The review inbox's pure derivation (`useReviewPrs` gathers the inputs): which project
 * and task each PR belongs to, its section, what is hidden, and the counts.
 *
 * Two steps, because branch matching needs reads in between:
 * 1. {@link indexReviewLinks}: repos → projects, projects → tasks, and which projects
 *    need their worktree branches (a PR there that no task links by url, not a fork's).
 * 2. {@link deriveReviewRows}: with those tasks' worktree paths and the projects'
 *    worktree branches, map PR → task (`mapPrsToTasks`, project by project: a branch
 *    name means something only in its repo), PR → section, then hide and count.
 *
 * @module worktrees/client/reviews/review-rows
 */
import { canonicalPrUrl } from '@slayzone/task-contracts'
import type { ReviewProjectRepo, ReviewTaskLink } from '../../server/review-links'
import {
  ACTIONABLE_REVIEW_SECTIONS,
  REVIEW_SECTIONS,
  isReviewPrHidden,
  sectionOf,
  type ReviewHidden,
  type ReviewPr,
  type ReviewSection
} from '../../shared/review-prs'
import type { DetectedWorktree } from '../../shared/types'
import { mapPrsToTasks } from '../pr-task-map'

/** A row tagged with the hub that answered it. */
type OnHub<T> = T & { hubId: string }

/** The task a PR belongs to. */
export interface ReviewPrTask {
  hubId: string
  taskId: string
  title: string
  status: string
  /** `url`: the task's linked `pr_url` (can be unlinked); `branch`: its worktree's branch. */
  linkedBy: 'url' | 'branch'
}

/** Where a PR was found: the hub whose computer's gh answered, and as whom. */
export interface ReviewPrSource {
  hubId: string
  /** The GitHub login that hub's gh is signed in as: the "me" of the PR's status. */
  viewer: string
}

/** One PR as the surfaces show it. */
export interface ReviewPrRow {
  pr: ReviewPr
  section: ReviewSection
  /** Where it was found; null: unknown (a sample row). */
  source: ReviewPrSource | null
  /** The project whose repo it is; null: none of the user's projects (the "Other" group). */
  project: { hubId: string; projectId: string } | null
  task: ReviewPrTask | null
}

/** A task link as `mapPrsToTasks` and `useTaskWorktreePaths` read it. */
export interface ReviewLinkTask {
  id: string
  /** Canonical (`canonicalPrUrl`). */
  pr_url: string | null
  has_worktree: boolean
  has_base_dir: boolean
  computer_id: string | null
  worktree_computer_id: string | null
  link: OnHub<ReviewTaskLink>
}

export interface ReviewLinkIndex {
  /** Lower-case `owner/name` → its projects (several projects, several hubs may share one). */
  projectsByRepo: Map<string, OnHub<ReviewProjectRepo>[]>
  /** {@link reviewProjectKey} → the project's tasks that may own a PR. */
  tasksByProject: Map<string, ReviewLinkTask[]>
  /** Projects whose worktree branches are needed, by {@link reviewProjectKey}. */
  branchProjects: Map<string, OnHub<ReviewProjectRepo>>
  /** Their tasks with a worktree: whose paths to read. */
  candidates: ReviewLinkTask[]
}

export const reviewProjectKey = (p: { hubId: string; projectId: string }): string =>
  `${p.hubId}\0${p.projectId}`

const canonical = (url: string): string => canonicalPrUrl(url) ?? url

export function indexReviewLinks(
  prs: readonly ReviewPr[],
  repos: readonly OnHub<ReviewProjectRepo>[],
  links: readonly OnHub<ReviewTaskLink>[]
): ReviewLinkIndex {
  const projectsByRepo = new Map<string, OnHub<ReviewProjectRepo>[]>()
  for (const r of repos) {
    if (!r.repo) continue
    projectsByRepo.set(r.repo, [...(projectsByRepo.get(r.repo) ?? []), r])
  }
  const tasksByProject = new Map<string, ReviewLinkTask[]>()
  for (const l of links) {
    const key = reviewProjectKey(l)
    tasksByProject.set(key, [
      ...(tasksByProject.get(key) ?? []),
      {
        id: l.taskId,
        pr_url: l.prUrl ? canonical(l.prUrl) : null,
        has_worktree: l.hasWorktree,
        has_base_dir: l.hasBaseDir,
        computer_id: l.computerId,
        worktree_computer_id: l.worktreeComputerId,
        link: l
      }
    ])
  }
  const linked = new Set(links.flatMap((l) => (l.prUrl ? [canonical(l.prUrl)] : [])))
  const branchProjects = new Map<string, OnHub<ReviewProjectRepo>>()
  for (const pr of prs) {
    if (pr.isCrossRepository || linked.has(canonical(pr.url))) continue
    for (const p of projectsByRepo.get(pr.repository.toLowerCase()) ?? [])
      branchProjects.set(reviewProjectKey(p), p)
  }
  const candidates = [...branchProjects.keys()].flatMap((key) =>
    (tasksByProject.get(key) ?? []).filter((t) => t.has_worktree)
  )
  return { projectsByRepo, tasksByProject, branchProjects, candidates }
}

/**
 * Per branch project: one of its tasks' worktrees to run `git worktree list` in.
 * `version` changes only when the answer could match differently: a PR of the repo
 * waiting for a branch match came or went, or one of the project's task worktree
 * paths changed (a row event). A probe is read again on a new version, not on a timer.
 */
export function reviewWorktreeProbes(
  index: ReviewLinkIndex,
  worktreePaths: ReadonlyMap<string, string>,
  prs: readonly ReviewPr[]
): { key: string; hubId: string; taskId: string; path: string; version: string }[] {
  const linked = new Set<string>()
  for (const tasks of index.tasksByProject.values())
    for (const t of tasks) if (t.pr_url) linked.add(t.pr_url)
  return [...index.branchProjects.entries()].flatMap(([key, p]) => {
    const tasks = index.tasksByProject.get(key) ?? []
    const probe = tasks.find((t) => worktreePaths.has(t.id))
    const path = probe ? worktreePaths.get(probe.id) : undefined
    if (!probe || !path) return []
    const heads = prs
      .filter(
        (pr) =>
          pr.repository.toLowerCase() === p.repo?.toLowerCase() &&
          !pr.isCrossRepository &&
          !linked.has(canonical(pr.url))
      )
      .map((pr) => `${canonical(pr.url)} ${pr.headRefName}`)
      .sort()
    const paths = tasks
      .flatMap((t) => {
        const at = t.has_worktree ? worktreePaths.get(t.id) : undefined
        return at ? [`${t.id} ${at}`] : []
      })
      .sort()
    const version = JSON.stringify([heads, paths])
    return [{ key, hubId: p.hubId, taskId: probe.id, path, version }]
  })
}

export interface ReviewRows {
  /** Visible PRs, in section order, most recently updated first within one. */
  rows: ReviewPrRow[]
  counts: Record<ReviewSection, number>
  /** needs + ret + ready. */
  actionable: number
  /** PRs hidden until they change. */
  hiddenCount: number
}

export function deriveReviewRows(input: {
  prs: readonly ReviewPr[]
  /** Canonical PR url → where it was found (`useReviewPrs` merges every hub's answer). */
  sources?: ReadonlyMap<string, ReviewPrSource>
  index: ReviewLinkIndex
  /** Task id → its worktree path (known ones only). */
  worktreePaths: ReadonlyMap<string, string>
  /** Project key → its repo's worktrees (with their branches). */
  worktreesByProject: ReadonlyMap<string, readonly DetectedWorktree[]>
  hidden: ReviewHidden
  now: Date
}): ReviewRows {
  const { prs, index, worktreePaths, worktreesByProject } = input
  const taskOf = new Map<string, ReviewPrTask>()
  for (const [repo, projects] of index.projectsByRepo) {
    const repoPrs = prs
      .filter((pr) => pr.repository.toLowerCase() === repo)
      .map((pr) => ({ ...pr, url: canonical(pr.url) }))
    if (repoPrs.length === 0) continue
    for (const p of projects) {
      const key = reviewProjectKey(p)
      const matched = mapPrsToTasks(
        repoPrs,
        index.tasksByProject.get(key) ?? [],
        worktreesByProject.get(key) ?? [],
        (t) => (t.has_worktree ? worktreePaths.get(t.id) : undefined)
      )
      for (const [url, t] of matched) {
        const linkedBy = t.pr_url === url ? 'url' : 'branch'
        const known = taskOf.get(url)
        // A linked url beats a branch match from another project of the same repo.
        if (known && (known.linkedBy === 'url' || linkedBy === 'branch')) continue
        taskOf.set(url, {
          hubId: t.link.hubId,
          taskId: t.id,
          title: t.link.title,
          status: t.link.status,
          linkedBy
        })
      }
    }
  }

  const all: ReviewPrRow[] = prs.flatMap((pr) => {
    const section = sectionOf(pr, input.now)
    if (!section) return []
    const project = index.projectsByRepo.get(pr.repository.toLowerCase())?.[0]
    return [
      {
        pr,
        section,
        source: input.sources?.get(canonical(pr.url)) ?? null,
        project: project ? { hubId: project.hubId, projectId: project.projectId } : null,
        task: taskOf.get(canonical(pr.url)) ?? null
      }
    ]
  })
  const visible = all.filter((r) => !isReviewPrHidden(input.hidden, r.pr))
  const order = (s: ReviewSection) => REVIEW_SECTIONS.indexOf(s)
  const rows = [...visible].sort(
    (a, b) =>
      order(a.section) - order(b.section) || Date.parse(b.pr.updatedAt) - Date.parse(a.pr.updatedAt)
  )
  const counts: Record<ReviewSection, number> = {
    needs: 0,
    ret: 0,
    ready: 0,
    wait: 0,
    drafts: 0,
    merging: 0
  }
  for (const r of rows) counts[r.section] += 1
  const actionable = ACTIONABLE_REVIEW_SECTIONS.reduce((n, s) => n + counts[s], 0)
  return { rows, counts, actionable, hiddenCount: all.length - visible.length }
}

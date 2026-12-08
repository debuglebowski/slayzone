import type { Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import type { ReviewPr, ReviewSection } from '@slayzone/worktrees/shared'
import type { ReviewPrRow } from '@slayzone/worktrees/client/reviews'

/**
 * Sample projects and tasks for the space builder's previews ("Mock data"): enough
 * variety that every block setting visibly changes something. Partial records — the preview only
 * reads display fields — cast to the full types. No worktrees and no folders, so the
 * tree's worktree-colour and skill lookups never ask a computer about made-up ids.
 */
const HOUR = 60 * 60 * 1000

const project = (id: string, name: string, color: string, sort_order: number): Project =>
  ({
    id,
    name,
    color,
    sort_order,
    starred: true,
    placements: [],
    resolved_computer_id: null,
    columns_config: null
  }) as unknown as Project

export const MOCK_PROJECTS: Project[] = [
  project('mock-p1', 'Acme Web', '#4ea4ff', 0),
  project('mock-p2', 'Mobile App', '#f2b84b', 1)
]

function task(
  id: string,
  projectId: string,
  title: string,
  extra: Partial<Task> & { order: number }
): Task {
  return {
    id,
    project_id: projectId,
    parent_id: null,
    title,
    status: 'todo',
    priority: 3,
    archived_at: null,
    is_temporary: false,
    is_blocked: false,
    snoozed_until: null,
    needs_attention: false,
    needs_attention_at: null,
    has_worktree: false,
    pinned: false,
    pin_order: 0,
    tree_collapsed: false,
    due_date: null,
    last_interaction_at: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...extra
  } as Task
}

/** Built relative to `now` so grouping by day has something in each bucket. */
export function mockTasks(now: number): Task[] {
  return [
    task('mock-a', 'mock-p1', 'Checkout redesign', {
      order: 0,
      status: 'in_progress',
      priority: 2,
      last_interaction_at: now - HOUR
    }),
    task('mock-b', 'mock-p1', 'Fix login redirect', {
      order: 1,
      status: 'review',
      priority: 1,
      needs_attention: true,
      needs_attention_at: now - 2 * HOUR,
      last_interaction_at: now - 2 * HOUR
    }),
    task('mock-c', 'mock-p1', 'Write release notes', {
      order: 2,
      status: 'todo',
      pinned: true
    }),
    task('mock-d', 'mock-p1', 'Card component', {
      order: 3,
      parent_id: 'mock-a',
      status: 'done',
      last_interaction_at: now - 30 * HOUR
    }),
    task('mock-e', 'mock-p1', 'Price formatting', {
      order: 4,
      parent_id: 'mock-a',
      status: 'in_progress',
      last_interaction_at: now - 3 * HOUR
    }),
    task('mock-f', 'mock-p2', 'Push notifications', {
      order: 0,
      status: 'todo',
      priority: 2,
      is_blocked: true,
      last_interaction_at: now - 4 * 24 * HOUR
    }),
    task('mock-g', 'mock-p2', 'Crash on launch', {
      order: 1,
      status: 'in_progress',
      priority: 1,
      needs_attention: true,
      needs_attention_at: now - 5 * HOUR,
      last_interaction_at: now - 5 * HOUR
    }),
    task('mock-h', 'mock-p2', 'Scratch terminal', {
      order: 2,
      status: 'in_progress',
      priority: 5,
      is_temporary: true
    }),
    task('mock-i', 'mock-p2', 'Onboarding copy', {
      order: 3,
      status: 'done',
      priority: 4,
      last_interaction_at: now - 20 * 24 * HOUR
    })
  ]
}

/** Sample agent notes (the Tasks block's status line). */
export const MOCK_STATUS_LINES: ReadonlyMap<string, string> = new Map([
  ['mock-a', 'Wiring the new summary card'],
  ['mock-e', 'Tests pass; formatting edge cases next'],
  ['mock-g', 'Found it: a nil session on cold start'],
  ['mock-c', 'Waiting for the changelog']
])

/** A sample open ask. */
export const MOCK_OPEN_ASKS: ReadonlySet<string> = new Set(['mock-g'])

/** The GitHub login the sample PRs are seen by. */
export const MOCK_REVIEW_VIEWER = 'me'

const reviewPr = (
  n: number,
  title: string,
  o: Partial<ReviewPr> & { section: ReviewSection; projectId: string | null }
): ReviewPrRow => {
  const { section, projectId, ...pr } = o
  return {
    pr: {
      url: `https://github.com/acme/web/pull/${n}`,
      number: n,
      title,
      body: '',
      repository: 'acme/web',
      author: 'me',
      isDraft: false,
      state: 'OPEN',
      mergedAt: null,
      updatedAt: '2026-01-01T00:00:00Z',
      headRefName: `feat/${n}`,
      baseRefName: 'main',
      isCrossRepository: false,
      additions: 10,
      deletions: 2,
      changedFiles: 1,
      reviewDecision: null,
      checks: { state: 'SUCCESS', failing: [], total: 1 },
      mergeQueuePosition: null,
      reviews: [],
      reviewRequests: [],
      viewerIsAuthor: true,
      requestedOfMe: null,
      ...pr
    },
    section,
    source: { hubId: 'mock-hub', viewer: MOCK_REVIEW_VIEWER },
    project: projectId ? { hubId: 'mock-hub', projectId } : null,
    task: null
  }
}

/** Sample pull requests (the Reviews block): one of each section, in section order. */
export const MOCK_REVIEW_ROWS: ReviewPrRow[] = [
  reviewPr(412, 'Checkout: one-page flow', {
    section: 'needs',
    projectId: 'mock-p1',
    viewerIsAuthor: false,
    author: 'dana',
    requestedOfMe: 'direct'
  }),
  reviewPr(87, 'Push permission prompt', {
    section: 'needs',
    projectId: 'mock-p2',
    viewerIsAuthor: false,
    author: 'sam',
    requestedOfMe: 'team'
  }),
  reviewPr(405, 'Fix login redirect', {
    section: 'ret',
    projectId: 'mock-p1',
    reviewDecision: 'CHANGES_REQUESTED'
  }),
  reviewPr(91, 'Crash on launch', {
    section: 'ready',
    projectId: 'mock-p2',
    reviewDecision: 'APPROVED'
  }),
  reviewPr(410, 'Price formatting', { section: 'wait', projectId: 'mock-p1' }),
  reviewPr(33, 'Docs: contributing guide', {
    section: 'drafts',
    projectId: null,
    isDraft: true
  }),
  reviewPr(399, 'Card component', {
    section: 'merging',
    projectId: 'mock-p1',
    state: 'MERGED',
    mergedAt: '2026-01-01T00:00:00Z'
  })
]

import { describe, expect, it } from 'vitest'
import {
  LinkedActionRefusedError,
  planLinkedActions,
  worktreeBranchNote,
  worktreeLosesWork,
  type CompletionLinks,
  type CompletionPrLink,
  type CompletionWorktreeLink
} from './completion-links'

const clean = (over: Partial<CompletionWorktreeLink> = {}): CompletionWorktreeLink => ({
  path: '/w',
  exists: true,
  shared: false,
  branch: 'feat',
  uncommitted: { staged: 0, unstaged: 0, untracked: 0, files: [] },
  unreachableCommits: 0,
  unpushedCommits: 0,
  unmergedCommits: 0,
  defaultBranch: 'main',
  ...over
})
const dirty = clean({
  uncommitted: { staged: 0, unstaged: 2, untracked: 1, files: ['a', 'b', 'c'] }
})
const pr = (over: Partial<CompletionPrLink> = {}): CompletionPrLink => ({
  url: 'https://github.com/o/r/pull/7',
  number: 7,
  title: 'PR',
  state: 'OPEN',
  isDraft: false,
  mergeable: 'MERGEABLE',
  checks: { passed: 1, failed: 0, pending: 0, total: 1 },
  source: 'linked',
  ...over
})
const links = (worktree: CompletionWorktreeLink | null, p: CompletionPrLink | null = null) => [
  { taskId: 'task-0001-aaaa', worktree, pr: p } satisfies CompletionLinks
]
const ASK = { worktree: 'ask', pr: 'ask' } as const

describe('worktree safety', () => {
  it('uncommitted files, commits on no branch or an unreadable state lose work', () => {
    expect(worktreeLosesWork(clean())).toBe(false)
    expect(worktreeLosesWork(dirty)).toBe(true)
    expect(worktreeLosesWork(clean({ branch: null, unreachableCommits: 2 }))).toBe(true)
    expect(worktreeLosesWork(clean({ error: 'offline' }))).toBe(true)
    // Already gone from disk: removing it only forgets the path.
    expect(worktreeLosesWork({ ...dirty, exists: false })).toBe(false)
  })

  it('commits kept on a branch are a note, not a loss', () => {
    const w = clean({ unpushedCommits: 2, unmergedCommits: 3 })
    expect(worktreeLosesWork(w)).toBe(false)
    expect(worktreeBranchNote(w)).toBe('2 commits not pushed, 3 not in main: kept on branch feat')
  })
})

describe('planLinkedActions', () => {
  it('absent choices keep everything', () => {
    expect(planLinkedActions(links(clean(), pr()), {}, ASK)).toEqual([
      { taskId: 'task-0001-aaaa', worktree: 'keep', pr: 'keep' }
    ])
  })

  it('explicit remove of a dirty worktree is refused; discardChanges removes it', () => {
    expect(() => planLinkedActions(links(dirty), { worktree: 'remove' }, ASK)).toThrow(
      LinkedActionRefusedError
    )
    expect(() => planLinkedActions(links(dirty), { worktree: 'remove' }, ASK)).toThrow(
      /3 uncommitted files/
    )
    expect(
      planLinkedActions(links(dirty), { worktree: 'remove', discardChanges: true }, ASK)[0].worktree
    ).toBe('remove')
  })

  it('a saved "remove" never removes a worktree that loses work', () => {
    const d = { worktree: 'remove', pr: 'ask' } as const
    expect(planLinkedActions(links(clean()), { worktree: 'default' }, d)[0].worktree).toBe('remove')
    const [kept] = planLinkedActions(links(dirty), { worktree: 'default' }, d)
    expect(kept.worktree).toBe('keep')
    expect(kept.worktreeNote).toMatch(/loses 3 uncommitted files/)
  })

  it('a shared worktree is always kept, even when forced', () => {
    const [p] = planLinkedActions(
      links(clean({ shared: true })),
      { worktree: 'remove', discardChanges: true },
      ASK
    )
    expect(p.worktree).toBe('keep')
    expect(p.worktreeNote).toMatch(/another open task/)
  })

  it('merge: a draft or conflicting PR is refused when asked, kept by a default', () => {
    expect(() =>
      planLinkedActions(links(null, pr({ isDraft: true })), { pr: 'merge' }, ASK)
    ).toThrow(/draft/)
    expect(() =>
      planLinkedActions(links(null, pr({ mergeable: 'CONFLICTING' })), { pr: 'merge' }, ASK)
    ).toThrow(/conflicts/)
    const [p] = planLinkedActions(
      links(null, pr({ isDraft: true })),
      { pr: 'default' },
      {
        worktree: 'ask',
        pr: 'merge'
      }
    )
    expect(p.pr).toBe('keep')
    expect(p.prNote).toMatch(/draft/)
    expect(planLinkedActions(links(null, pr()), { pr: 'merge' }, ASK)[0].pr).toBe('merge')
  })

  it('a closed or merged PR is left alone', () => {
    expect(
      planLinkedActions(links(null, pr({ state: 'MERGED' })), { pr: 'close' }, ASK)[0].pr
    ).toBe('keep')
  })

  it('refusals of a batch are reported together', () => {
    const batch: CompletionLinks[] = [
      { taskId: 'a'.repeat(8), worktree: dirty, pr: null },
      { taskId: 'b'.repeat(8), worktree: null, pr: pr({ isDraft: true }) }
    ]
    const err = (() => {
      try {
        planLinkedActions(batch, { worktree: 'remove', pr: 'merge' }, ASK)
      } catch (e) {
        return e
      }
    })() as LinkedActionRefusedError
    expect(err.reasons).toHaveLength(2)
  })
})

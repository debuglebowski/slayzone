import { describe, expect, it } from 'vitest'
import { askArtifacts, askContextArtifacts, resolveAskArtifact } from './askArtifacts'

const arts = [
  { id: '416b87b4-1111-4aaa-8bbb-000000000001', title: 'snapshot-diff.png' },
  { id: '416b0000-2222-4aaa-8bbb-000000000002', title: 'reports/xcodebuild-tests.html' },
  { id: '9f00aa11-3333-4aaa-8bbb-000000000003', title: 'Notes.md' },
  { id: 'abcdabcd-4444-4aaa-8bbb-000000000004', title: 'notes.MD' }
]

const title = (ref: string) => resolveAskArtifact(ref, arts)?.title ?? null

describe('resolveAskArtifact', () => {
  it('by id, then by name', () => {
    expect(title(arts[2].id)).toBe('Notes.md')
    expect(title('snapshot-diff.png')).toBe('snapshot-diff.png')
    expect(title('  snapshot-diff.png ')).toBe('snapshot-diff.png')
  })

  it('an exact name wins over one that differs only in case', () => {
    expect(title('Notes.md')).toBe('Notes.md')
    expect(title('notes.MD')).toBe('notes.MD')
    // Two match ignoring case: ambiguous.
    expect(title('NOTES.md')).toBeNull()
  })

  it('by file name, without its folder', () => {
    expect(title('xcodebuild-tests.html')).toBe('reports/xcodebuild-tests.html')
    expect(title('out/snapshot-diff.png')).toBe('snapshot-diff.png')
  })

  it('by a unique id prefix of 4+ characters', () => {
    expect(title('9f00')).toBe('Notes.md')
    expect(title('416b87')).toBe('snapshot-diff.png')
    expect(title('416b')).toBeNull() // two artifacts
    expect(title('9f0')).toBeNull() // too short
  })

  it('nothing for a ref that is not one of the task artifacts', () => {
    expect(title('missing.png')).toBeNull()
    expect(title('')).toBeNull()
    expect(resolveAskArtifact('a.png', [])).toBeNull()
  })
})

describe('askArtifacts', () => {
  it('keeps every ref in order, with what it names', () => {
    expect(
      askArtifacts(['Notes.md', 'gone.txt'], arts).map((x) => [x.ref, x.artifact?.id ?? null])
    ).toEqual([
      ['Notes.md', arts[2].id],
      ['gone.txt', null]
    ])
  })
})

describe('askContextArtifacts', () => {
  const task = [
    { id: 'a1', title: 'old-notes.md', updated_at: '2026-12-01T10:00:00Z' },
    { id: 'a2', title: 'prototypes/sidebar-builder.html', updated_at: '2026-12-02T10:00:00Z' },
    { id: 'a3', title: 'newest.png', updated_at: '2026-12-05T10:00:00Z' },
    { id: 'a4', title: 'md', updated_at: '2026-12-03T10:00:00Z' }
  ]
  const ask = (over: Partial<Parameters<typeof askContextArtifacts>[0]> = {}) => ({
    question: 'Fix the starter file?',
    context: null,
    options: [],
    artifacts: [],
    ...over
  })
  const ids = (x: ReturnType<typeof askContextArtifacts>) =>
    x.refs.map((r) => r.artifact?.id ?? r.ref)

  it('the artifacts the ask names, when it names some', () => {
    const got = askContextArtifacts(ask({ artifacts: ['newest.png', 'gone.txt'] }), task)
    expect(got.named).toBe(true)
    expect(ids(got)).toEqual(['a3', 'gone.txt'])
  })

  it('else the task artifacts its text mentions first, then the newest', () => {
    const got = askContextArtifacts(
      ask({ options: [{ title: 'Yes', description: 'Fix it in sidebar-builder.html' }] }),
      task
    )
    expect(got.named).toBe(false)
    expect(ids(got)).toEqual(['a2', 'a3', 'a4', 'a1'])
  })

  it('a name too short to be a mention is not one', () => {
    // "md" appears in "...md?" but is too short to count.
    expect(ids(askContextArtifacts(ask({ question: 'Rename md?' }), task))[0]).toBe('a3')
  })

  it('at most `max`, and none when the task has none', () => {
    expect(ids(askContextArtifacts(ask(), task, 2))).toEqual(['a3', 'a4'])
    expect(askContextArtifacts(ask(), []).refs).toEqual([])
  })
})

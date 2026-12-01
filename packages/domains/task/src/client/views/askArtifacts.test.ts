import { describe, expect, it } from 'vitest'
import { askArtifacts, resolveAskArtifact } from './askArtifacts'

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

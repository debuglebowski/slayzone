/**
 * Agent reports: who may write what, and what a task's reports imply.
 */
import { describe, expect, test } from 'vitest'
import {
  checkReportInput,
  deriveReports,
  removedReportTypeHint,
  replyLine,
  REPLY_MAX,
  reportInput,
  reportPayload,
  statusLine,
  type TaskReport
} from './reports.js'

let seq = 0
function r(type: string, fields: Partial<TaskReport> = {}): TaskReport {
  seq++
  return {
    id: fields.id ?? `r${seq}`,
    taskId: 't1',
    type,
    text: null,
    ref: null,
    item: null,
    payload: null,
    author: { type: 'agent', id: 'claude-code' },
    createdAt: `2026-12-01T10:${String(seq).padStart(2, '0')}:00.000Z`,
    ...fields
  }
}

describe('checkReportInput', () => {
  test('an agent or the user writes a note, with text', () => {
    for (const author of ['agent', 'user'] as const) {
      expect(checkReportInput({ type: 'note', text: 'hi' }, author)).toBeNull()
      expect(checkReportInput({ type: 'note' }, author)).toMatch(/a note report needs text/)
    }
  })

  test('a hook writes reply and todo, nothing else', () => {
    expect(checkReportInput({ type: 'reply', text: 'Fixed it' }, 'hook')).toBeNull()
    expect(checkReportInput({ type: 'reply' }, 'hook')).toMatch(/needs text/)
    expect(checkReportInput({ type: 'todo', item: 'snap' }, 'hook')).toBeNull()
    expect(checkReportInput({ type: 'todo' }, 'hook')).toMatch(/todo/)
    // An older computer still relays its hook asks: refused, so the hub stores none.
    expect(checkReportInput({ type: 'ask', text: 'Q?' }, 'hook')).not.toBeNull()
    expect(checkReportInput({ type: 'answer', text: 'A' }, 'hook')).not.toBeNull()
    expect(checkReportInput({ type: 'note', text: 'x' }, 'hook')).toMatch(/hook cannot/)
  })

  test('agents and users cannot write a reply or a todo', () => {
    expect(checkReportInput({ type: 'reply', text: 'x' }, 'agent')).toMatch(/only a note/)
    expect(checkReportInput({ type: 'todo', item: 'x' }, 'agent')).toMatch(/no slay report todo/)
  })

  test('a removed type is refused with its replacement', () => {
    expect(checkReportInput({ type: 'done', text: 'x' }, 'agent')).toBe(
      'slay report done was removed: set the task to review instead: slay tasks update --status review'
    )
    expect(checkReportInput({ type: 'blocked', text: 'x' }, 'agent')).toMatch(
      /slay tasks blockers --add/
    )
    expect(checkReportInput({ type: 'ask', text: 'x' }, 'agent')).toMatch(/your own session/)
    expect(checkReportInput({ type: 'answer', text: 'x' }, 'user')).toMatch(/slay agent send/)
    expect(removedReportTypeHint('wait')).toMatch(/slay agent wait --controlled/)
    expect(removedReportTypeHint('note')).toBeNull()
  })

  test('any other type is refused', () => {
    expect(checkReportInput({ type: 'milestone', text: 'v1' }, 'agent')).toMatch(
      /only a note can be reported/
    )
  })

  test('the type is a lowercase word', () => {
    expect(reportInput.safeParse({ type: 'Note' }).success).toBe(false)
    expect(reportInput.safeParse({ type: 'pr-review' }).success).toBe(true)
  })
})

test('reportPayload keeps only what was given', () => {
  expect(reportPayload({ type: 'note', text: 'x' })).toBeNull()
  expect(
    reportPayload({ type: 'todo', item: 'a', state: 'done', payload: { tabId: 't' } })
  ).toEqual({ tabId: 't', state: 'done' })
})

describe('deriveReports', () => {
  test('the newest note or reply is the headline', () => {
    expect(
      deriveReports([r('note', { text: 'old' }), r('note', { text: 'new' })]).headline?.text
    ).toBe('new')
    const d = deriveReports([
      r('note', { text: 'working' }),
      r('reply', { text: 'Fixed the scope', author: { type: 'hook', id: 'claude-code' } }),
      r('todo', { item: 'x', text: 'x' })
    ])
    expect(d.headline).toMatchObject({ type: 'reply', text: 'Fixed the scope' })
  })

  test('legacy done / blocked rows still count as the headline when newest', () => {
    const d = deriveReports([r('note', { text: 'working' }), r('blocked', { text: 'CI' })])
    expect(d.headline).toMatchObject({ type: 'blocked', text: 'CI' })
    const later = deriveReports([r('done', { text: 'shipped' }), r('reply', { text: 'More' })])
    expect(later.headline?.type).toBe('reply')
  })

  test('legacy asks are kept but imply nothing', () => {
    const d = deriveReports([
      r('ask', { id: 'a1', text: 'Q?' }),
      r('answer', { ref: 'a1', text: 'A' })
    ])
    expect(d).toEqual({ headline: null, todos: [] })
  })

  test('todos: the last state per id wins, first-seen order kept', () => {
    const d = deriveReports([
      r('todo', { item: 'a', text: 'Unit tests', payload: { state: 'doing' } }),
      r('todo', { item: 'b', text: 'E2E' }),
      r('todo', { item: 'a', payload: { state: 'done' } })
    ])
    expect(d.todos.map((t) => [t.item, t.text, t.state])).toEqual([
      ['a', 'Unit tests', 'done'],
      ['b', 'E2E', 'open']
    ])
  })

  test('order does not depend on input order', () => {
    const a = r('note', { text: 'first' })
    const b = r('note', { text: 'second' })
    expect(deriveReports([b, a]).headline?.text).toBe('second')
  })
})

test('statusLine labels legacy done and blocked; a note or reply stays as written', () => {
  expect(statusLine('note', 'Root cause found')).toBe('Root cause found')
  expect(statusLine('reply', 'All green')).toBe('All green')
  expect(statusLine('done', 'Ready to review')).toBe('Done: Ready to review')
  expect(statusLine('blocked', 'No access')).toBe('Blocked: No access')
})

describe('replyLine', () => {
  test('the first non-empty line, markdown stripped, whitespace collapsed', () => {
    expect(replyLine('\n\n## Fixed the   **upload** scope\nmore')).toBe('Fixed the upload scope')
    expect(replyLine('> - `pnpm test` passes, *all* green')).toBe('pnpm test passes, all green')
    expect(replyLine('1. __Done__ with ~~old~~ snake_case_name')).toBe(
      'Done with old snake_case_name'
    )
    expect(replyLine('   \n\t\n')).toBeNull()
    expect(replyLine('```\n')).toBeNull()
  })

  test('code fences and horizontal rules are skipped', () => {
    expect(replyLine('```ts\ncode()\n```')).toBe('code()')
    expect(replyLine('~~~\nx')).toBe('x')
    expect(replyLine('---\nAfter the rule')).toBe('After the rule')
    expect(replyLine('* * *\n___\nText')).toBe('Text')
    expect(replyLine('---')).toBeNull()
  })

  test('clipped to REPLY_MAX', () => {
    const line = replyLine('x'.repeat(1000))!
    expect(line.length).toBe(REPLY_MAX)
    expect(line.endsWith('…')).toBe(true)
  })
})

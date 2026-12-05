/**
 * Agent reports: the input rules and what a task's reports imply.
 */
import { describe, expect, test } from 'vitest'
import {
  answerMessage,
  checkReportInput,
  deriveReports,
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
  test('each known type needs its fields', () => {
    expect(checkReportInput({ type: 'note' })).toMatch(/text/)
    expect(checkReportInput({ type: 'note', text: 'hi' })).toBeNull()
    expect(checkReportInput({ type: 'ask' })).toMatch(/question/)
    expect(checkReportInput({ type: 'todo', item: 'snap' })).toBeNull()
    expect(checkReportInput({ type: 'todo' })).toMatch(/todo/)
    expect(checkReportInput({ type: 'answer', text: 'Yes' })).toMatch(/ref/)
    expect(checkReportInput({ type: 'answer', ref: 'a1' })).toMatch(/text/)
    expect(checkReportInput({ type: 'forward', ref: 'a1' })).toBeNull()
    for (const type of ['done', 'waiting', 'blocked']) {
      expect(checkReportInput({ type })).toMatch(/text/)
      expect(checkReportInput({ type, text: 'x' })).toBeNull()
    }
  })

  test('unknown types are kept when they carry something', () => {
    expect(checkReportInput({ type: 'milestone', text: 'v1 shipped' })).toBeNull()
    expect(checkReportInput({ type: 'metric', payload: { p95: 182 } })).toBeNull()
    expect(checkReportInput({ type: 'metric' })).toMatch(/text or a payload/)
  })

  test('the type is a lowercase word', () => {
    expect(reportInput.safeParse({ type: 'Note' }).success).toBe(false)
    expect(reportInput.safeParse({ type: 'pr-review' }).success).toBe(true)
  })
})

test('reportPayload keeps only what was given', () => {
  expect(reportPayload({ type: 'note', text: 'x' })).toBeNull()
  expect(
    reportPayload({
      type: 'ask',
      text: 'q',
      context: 'c',
      options: [{ title: 'A', description: 'a' }],
      artifacts: ['diff.png']
    })
  ).toEqual({
    context: 'c',
    options: [{ title: 'A', description: 'a' }],
    artifacts: ['diff.png']
  })
})

describe('deriveReports', () => {
  test('the newest note is the headline', () => {
    const d = deriveReports([r('note', { text: 'old' }), r('note', { text: 'new' })])
    expect(d.headline?.text).toBe('new')
  })

  test('done, waiting and blocked are status reports: the newest one is the headline', () => {
    const d = deriveReports([
      r('note', { text: 'working' }),
      r('blocked', { text: 'no staging access' }),
      r('todo', { item: 'x', text: 'x' })
    ])
    expect(d.headline?.type).toBe('blocked')
    expect(d.headline?.text).toBe('no staging access')
    const later = deriveReports([r('waiting', { text: 'CI' }), r('done', { text: 'shipped' })])
    expect(later.headline?.type).toBe('done')
  })

  test('an ask stays open until its first answer; later answers are ignored', () => {
    const ask = r('ask', {
      id: 'ask1',
      text: 'Re-record?',
      payload: {
        context: 'ctx',
        options: [{ title: 'Yes' }, { title: 'No', description: 'pin' }],
        artifacts: ['d.png']
      }
    })
    const open = deriveReports([ask]).asks[0]
    expect(open).toMatchObject({
      question: 'Re-record?',
      context: 'ctx',
      options: [{ title: 'Yes' }, { title: 'No', description: 'pin' }],
      artifacts: ['d.png'],
      answer: null
    })
    const d = deriveReports([
      ask,
      r('forward', { ref: 'ask1' }),
      r('answer', {
        ref: 'ask1',
        text: 'Yes',
        author: { type: 'user', id: 'u1' }
      }),
      r('answer', { ref: 'ask1', text: 'No' })
    ])
    expect(d.asks[0].answer).toMatchObject({
      text: 'Yes',
      author: { type: 'user', id: 'u1' }
    })
    expect(d.asks[0].forwardedAt).not.toBeNull()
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

  test('a handoff names who has the ask; a forward hands it back; same-millisecond replies count', () => {
    const at = '2026-12-01T09:00:00.000Z'
    const ask = r('ask', { id: 'zz-ask', text: 'Q?', createdAt: at })
    const handoff = r('handoff', {
      id: 'aa-handoff',
      ref: 'zz-ask',
      payload: { to: 't9' },
      createdAt: at
    })
    expect(deriveReports([ask, handoff]).asks[0].handedTo).toBe('t9')
    const back = r('forward', { ref: 'zz-ask' })
    expect(deriveReports([ask, handoff, back]).asks[0]).toMatchObject({ handedTo: null })
    expect(checkReportInput({ type: 'handoff', ref: 'a' })).toMatch(/payload.to/)
  })

  test('order does not depend on input order', () => {
    const a = r('note', { text: 'first' })
    const b = r('note', { text: 'second' })
    expect(deriveReports([b, a]).headline?.text).toBe('second')
  })
})

test('answerMessage names the question and the ask', () => {
  expect(answerMessage({ id: '1234567890ab', question: 'Ship it?' }, 'Yes')).toBe(
    'Answer to your question “Ship it?” (ask 12345678): Yes'
  )
})

test('statusLine labels done, waiting and blocked; a note stays as written', () => {
  expect(statusLine('note', 'Root cause found')).toBe('Root cause found')
  expect(statusLine('done', 'Ready to review')).toBe('Done: Ready to review')
  expect(statusLine('waiting', 'CI')).toBe('Waiting: CI')
  expect(statusLine('blocked', 'No access')).toBe('Blocked: No access')
})

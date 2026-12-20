/**
 * agent-schedules: the schedules an agent set (`CronCreate`), read from its tool
 * calls. Result shapes: Claude Code 2.1.347 (recorded).
 */
import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import {
  applyScheduleEvent,
  EMPTY_SCHEDULE_BOOK,
  liveSchedules,
  nextCronMatch,
  nextScheduleRun,
  type ScheduleBook
} from './agent-schedules'

const AT = new Date(2026, 11, 20, 8, 41, 30).getTime()

const call = (id: string, name: string, input: Record<string, unknown>): AgentEvent => ({
  kind: 'tool-call',
  id,
  name,
  input
})
const result = (
  toolUseId: string,
  rawContent: unknown,
  structured: unknown,
  isError = false
): AgentEvent => ({ kind: 'tool-result', toolUseId, isError, rawContent, structured })

const fold = (events: AgentEvent[], at = AT, book: ScheduleBook = EMPTY_SCHEDULE_BOOK) =>
  events.reduce((b, e) => applyScheduleEvent(b, e, at), book)

const recurring = (): AgentEvent[] => [
  call('toolu_1', 'CronCreate', { cron: '7 * * * *', prompt: 'check subtasks' }),
  result(
    'toolu_1',
    'Scheduled recurring job 1d3201b2 (Every hour at :07). Next run: Dec 20 9:10am. Session-only (not written to disk, dies when Claude exits). Auto-expires after 30 days. Use CronDelete to cancel sooner.',
    {
      id: '1d3201b2',
      humanSchedule: 'Every hour at :07',
      recurring: true,
      durable: false,
      nextFireAt: AT + 30 * 60_000,
      maxAgeMs: 2_592_000_000
    }
  )
]
const oneShot = (): AgentEvent[] => [
  call('toolu_2', 'CronCreate', {
    cron: '13 9 21 12 *',
    prompt: 'Check Google Admin',
    recurring: false
  }),
  result(
    'toolu_2',
    'Scheduled one-shot task 0d171693 (13 9 21 12 *). Next run: Dec 21 9:13am. Session-only (not written to disk, dies when Claude exits). It will fire once then auto-delete.',
    {
      id: '0d171693',
      humanSchedule: '13 9 21 12 *',
      recurring: false,
      durable: false,
      nextFireAt: AT + 86_400_000
    }
  )
]

describe('applyScheduleEvent', () => {
  it('CronCreate → a schedule: id, readable schedule, first run, expiry', () => {
    const book = fold([...recurring(), ...oneShot()])
    expect([...book.schedules.values()]).toEqual([
      {
        id: '1d3201b2',
        toolUseId: 'toolu_1',
        cron: '7 * * * *',
        schedule: 'Every hour at :07',
        prompt: 'check subtasks',
        recurring: true,
        createdAt: AT,
        firstRunAt: AT + 30 * 60_000,
        expiresAt: AT + 2_592_000_000,
        lastRunAt: null
      },
      {
        id: '0d171693',
        toolUseId: 'toolu_2',
        cron: '13 9 21 12 *',
        schedule: '13 9 21 12 *',
        prompt: 'Check Google Admin',
        recurring: false,
        createdAt: AT,
        firstRunAt: AT + 86_400_000,
        expiresAt: null,
        lastRunAt: null
      }
    ])
    expect(book.calls.size).toBe(0)
  })

  it('a result without `structured` (an older CLI) is read from its text', () => {
    const [c] = oneShot()
    const book = fold([
      c!,
      result(
        'toolu_2',
        [
          {
            type: 'text',
            text: 'Scheduled one-shot task 0d171693 (13 9 21 12 *). Next run: Dec 21 9:13am.'
          }
        ],
        null
      )
    ])
    expect(book.schedules.get('0d171693')).toMatchObject({ recurring: false, firstRunAt: null })
  })

  it('an error result, or a sub-agent’s call, sets nothing', () => {
    const [c] = recurring()
    expect(fold([c!, result('toolu_1', 'Invalid cron', null, true)]).schedules.size).toBe(0)
    const sub = { ...c!, parentToolUseId: 'toolu_agent' } as AgentEvent
    expect(fold([sub, recurring()[1]!]).schedules.size).toBe(0)
  })

  it('CronDelete → gone', () => {
    const book = fold([
      ...recurring(),
      ...oneShot(),
      call('toolu_3', 'CronDelete', { id: '1d3201b2' }),
      result('toolu_3', 'Cancelled job 1d3201b2.', { id: '1d3201b2' })
    ])
    expect([...book.schedules.keys()]).toEqual(['0d171693'])
  })

  it('CronDelete without `structured`: its input names the job', () => {
    const book = fold([
      ...recurring(),
      call('toolu_3', 'CronDelete', { id: '1d3201b2' }),
      result('toolu_3', 'Cancelled job 1d3201b2.', null)
    ])
    expect(book.schedules.size).toBe(0)
  })

  it('CronList → the CLI’s list: unknown ones added, missing ones dropped, known kept', () => {
    const book = fold([
      ...recurring(),
      ...oneShot(),
      call('toolu_4', 'CronList', {}),
      result('toolu_4', '…', {
        jobs: [
          {
            id: '1d3201b2',
            cron: '7 * * * *',
            humanSchedule: 'Every hour at :07',
            prompt: 'check subtasks',
            recurring: true,
            durable: false
          },
          {
            id: '79b31566',
            cron: '*/10 * * * *',
            humanSchedule: 'Every 10 minutes',
            prompt: 'Improve it',
            recurring: true
          }
        ]
      })
    ])
    expect([...book.schedules.keys()]).toEqual(['1d3201b2', '79b31566'])
    expect(book.schedules.get('1d3201b2')?.toolUseId).toBe('toolu_1')
    expect(book.schedules.get('79b31566')).toMatchObject({
      toolUseId: '',
      schedule: 'Every 10 minutes'
    })
  })

  it('its prompt ran: a one-shot is done, a recurring one records the run', () => {
    let book = fold([...recurring(), ...oneShot()])
    book = applyScheduleEvent(
      book,
      { kind: 'scheduled-prompt', uuid: 'f1', prompt: 'Check Google Admin' },
      AT + 5
    )
    expect([...book.schedules.keys()]).toEqual(['1d3201b2'])
    book = applyScheduleEvent(
      book,
      { kind: 'scheduled-prompt', uuid: 'f2', prompt: 'check subtasks\n' },
      AT + 9
    )
    expect(book.schedules.get('1d3201b2')?.lastRunAt).toBe(AT + 9)
  })

  it('a prompt no schedule has changes nothing (same book)', () => {
    const book = fold(recurring())
    expect(applyScheduleEvent(book, { kind: 'scheduled-prompt', uuid: 'f', prompt: 'x' }, AT)).toBe(
      book
    )
  })

  it('the process ended: every schedule died with it', () => {
    const book = fold([...recurring(), { kind: 'process-exit', code: 0, signal: null }])
    expect(book.schedules.size).toBe(0)
  })

  it('unrelated events keep the same book', () => {
    const book = fold(recurring())
    expect(applyScheduleEvent(book, { kind: 'stderr', text: 'x' }, AT)).toBe(book)
    expect(applyScheduleEvent(book, call('toolu_9', 'Bash', { command: 'ls' }), AT)).toBe(book)
  })
})

describe('liveSchedules', () => {
  it('a recurring one past its max age is no longer listed', () => {
    const book = fold(recurring())
    expect(liveSchedules(book, AT + 1000)).toHaveLength(1)
    expect(liveSchedules(book, AT + 2_592_000_000)).toHaveLength(0)
  })
})

describe('nextScheduleRun', () => {
  it('the CLI’s first run until then; then the next cron match', () => {
    const s = fold(recurring()).schedules.get('1d3201b2')!
    expect(nextScheduleRun(s, AT)).toBe(AT + 30 * 60_000)
    const ran = { ...s, lastRunAt: AT + 30 * 60_000 }
    expect(nextScheduleRun(ran, AT + 31 * 60_000)).toBe(new Date(2026, 11, 20, 10, 7).getTime())
  })

  it('a one-shot keeps its run time, also once it is past', () => {
    const s = fold(oneShot()).schedules.get('0d171693')!
    expect(nextScheduleRun(s, AT + 2 * 86_400_000)).toBe(AT + 86_400_000)
  })
})

describe('nextCronMatch', () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number) =>
    new Date(y, mo - 1, d, h, mi).getTime()

  it('lists, steps, ranges', () => {
    expect(nextCronMatch('13,43 * * * *', at(2026, 12, 20, 8, 41))).toBe(at(2026, 12, 20, 8, 43))
    expect(nextCronMatch('*/5 * * * *', at(2026, 12, 20, 8, 41))).toBe(at(2026, 12, 20, 8, 45))
    expect(nextCronMatch('0 9-17/4 * * *', at(2026, 12, 20, 13, 0))).toBe(at(2026, 12, 20, 17, 0))
  })

  it('strictly after: the same minute is not next', () => {
    expect(nextCronMatch('41 8 * * *', at(2026, 12, 20, 8, 41))).toBe(at(2026, 12, 21, 8, 41))
  })

  it('a date: this year, else next', () => {
    expect(nextCronMatch('13 9 21 12 *', at(2026, 12, 20, 8, 41))).toBe(at(2026, 12, 21, 9, 13))
    expect(nextCronMatch('13 9 1 1 *', at(2026, 12, 20, 8, 41))).toBe(at(2027, 1, 1, 9, 13))
  })

  it('weekdays (7 = Sunday); day of month OR day of week when both are set', () => {
    // 2026-12-20 is a Sunday.
    expect(nextCronMatch('0 9 * * 1-5', at(2026, 12, 20, 8, 0))).toBe(at(2026, 12, 21, 9, 0))
    expect(nextCronMatch('0 9 * * 7', at(2026, 12, 20, 8, 0))).toBe(at(2026, 12, 20, 9, 0))
    expect(nextCronMatch('0 9 25 * 2', at(2026, 12, 20, 10, 0))).toBe(at(2026, 12, 22, 9, 0))
  })

  it('not an expression it reads: null', () => {
    expect(nextCronMatch('@hourly', 0)).toBeNull()
    expect(nextCronMatch('61 * * * *', 0)).toBeNull()
    expect(nextCronMatch('0 0 31 2 *', 0)).toBeNull()
  })
})

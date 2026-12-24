/**
 * Typed snooze times, English and Swedish: the moment each phrase means, from `now`.
 * A day without a time wakes at 08:00 (the workday start, like the presets); vague
 * parts of a day take the workday's hours (morning 08, lunch 12, afternoon 13, end of
 * day 17, evening 18, night 22). Each row: what is typed → `YYYY-MM-DD HH:mm`, or null.
 */
import { setDateLocale } from '@slayzone/date-format'
import { describe, expect, it } from 'vitest'
import { parseSnoozeText, type SnoozeParseOptions } from './snooze-text'

const WED = new Date(2026, 11, 9, 11, 20) // Wed 2026-12-09 11:20 local

const pad = (n: number) => String(n).padStart(2, '0')
const show = (d: Date | null) =>
  d &&
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}${d.getSeconds() ? `:${pad(d.getSeconds())}` : ''}`
const at = (text: string, now = WED, opts: SnoozeParseOptions = { locale: 'en-US' }) =>
  show(parseSnoozeText(text, now, opts))

type Row = [typed: string, expected: string | null]
const table = (name: string, rows: Row[], now = WED, opts?: SnoozeParseOptions) =>
  describe(name, () => {
    it.each(rows)('%j → %s', (typed, expected) => {
      expect(at(typed, now, opts)).toBe(expected)
    })
  })

table('nothing a time: null', [
  ['', null],
  ['in a sec', null],
  ['in 10 seconds', null],
  ['   ', null],
  ['banana', null],
  ['asdf qwer', null],
  ['next', null],
  ['in', null],
  ['om', null],
  ['kl', null],
  ['24', null],
  ['99', null],
  ['the 32nd', null]
])

table('vague, but still a time: from now', [
  ['asap', '2026-12-09 11:50'],
  ['ASAP!', '2026-12-09 11:50'],
  ['as soon as possible', '2026-12-09 11:50'],
  ['soon', '2026-12-09 12:20'],
  ['sooon', '2026-12-09 12:20'],
  ['snart', '2026-12-09 12:20'],
  ['later', '2026-12-09 14:20'],
  ['lter', '2026-12-09 14:20'],
  ['until later', '2026-12-09 14:20'],
  ['senare', '2026-12-09 14:20'],
  ['later today', '2026-12-09 16:00'],
  ['senare idag', '2026-12-09 16:00']
])

table('relative, English: from now, to the minute', [
  ['in 20 min', '2026-12-09 11:40'],
  ['in 20 mins', '2026-12-09 11:40'],
  ['20 minutes', '2026-12-09 11:40'],
  ['20min', '2026-12-09 11:40'],
  ['20 mn', '2026-12-09 11:40'],
  ['20m', '2026-12-09 11:40'],
  ['45m', '2026-12-09 12:05'],
  ['2h', '2026-12-09 13:20'],
  ['3h', '2026-12-09 14:20'],
  ['in 2h', '2026-12-09 13:20'],
  ['+2h', '2026-12-09 13:20'],
  ['2 hrs', '2026-12-09 13:20'],
  ['2 hours', '2026-12-09 13:20'],
  ['in 3 hours', '2026-12-09 14:20'],
  ['in 30 minutes', '2026-12-09 11:50'],
  ['1.5 hours', '2026-12-09 12:50'],
  ['in 1.5 hours', '2026-12-09 12:50'],
  ['1.5h', '2026-12-09 12:50'],
  ['1,5h', '2026-12-09 12:50'],
  ['1h30', '2026-12-09 12:50'],
  ['1h 30m', '2026-12-09 12:50'],
  ['1h30m', '2026-12-09 12:50'],
  ['1 hour 30 minutes', '2026-12-09 12:50'],
  ['90m', '2026-12-09 12:50'],
  ['90 min', '2026-12-09 12:50'],
  ['half an hour', '2026-12-09 11:50'],
  ['in half an hour', '2026-12-09 11:50'],
  ['an hour and a half', '2026-12-09 12:50'],
  ['in an hour and a half', '2026-12-09 12:50'],
  ['1 and a half hours', '2026-12-09 12:50'],
  ['2 and a half hours', '2026-12-09 13:50'],
  ['quarter of an hour', '2026-12-09 11:35'],
  ['in a quarter of an hour', '2026-12-09 11:35'],
  ['in an hour', '2026-12-09 12:20'],
  ['in two hours', '2026-12-09 13:20'],
  ['in a couple of hours', '2026-12-09 13:20'],
  ['in a few hours', '2026-12-09 14:20']
])

table('relative days, weeks, months: that day at 08:00', [
  ['2d', '2026-12-11 08:00'],
  ['in 2 days', '2026-12-11 08:00'],
  ['2 days', '2026-12-11 08:00'],
  ['1w', '2026-12-16 08:00'],
  ['1 week', '2026-12-16 08:00'],
  ['in a week', '2026-12-16 08:00'],
  ['in 2 weeks', '2026-12-23 08:00'],
  ['in a month', '2027-01-09 08:00'],
  ['2mo', '2027-02-09 08:00'],
  ['in 5 days 3pm', '2026-12-14 15:00'],
  ['in 3 days at 10', '2026-12-12 10:00']
])

table('relative, Swedish', [
  ['om en timme', '2026-12-09 12:20'],
  ['om 1 timme', '2026-12-09 12:20'],
  ['om 2 timmar', '2026-12-09 13:20'],
  ['om två timmar', '2026-12-09 13:20'],
  ['om tva timmar', '2026-12-09 13:20'],
  ['om ett par timmar', '2026-12-09 13:20'],
  ['om 20 min', '2026-12-09 11:40'],
  ['om 20 minuter', '2026-12-09 11:40'],
  ['om tjugo minuter', '2026-12-09 11:40'],
  ['om en halvtimme', '2026-12-09 11:50'],
  ['en halvtimme', '2026-12-09 11:50'],
  ['om en halv timme', '2026-12-09 11:50'],
  ['om en kvart', '2026-12-09 11:35'],
  ['om tre kvart', '2026-12-09 12:05'],
  ['om en och en halv timme', '2026-12-09 12:50'],
  ['om 1,5 timme', '2026-12-09 12:50'],
  ['om 2 dagar', '2026-12-11 08:00'],
  ['om en vecka', '2026-12-16 08:00'],
  ['om två veckor', '2026-12-23 08:00'],
  ['2v', '2026-12-23 08:00'],
  ['om 2 v', '2026-12-23 08:00'],
  ['om en månad', '2027-01-09 08:00'],
  ['i övermorgon', '2026-12-11 08:00'],
  ['övermorgon', '2026-12-11 08:00']
])

table('clock times: the next one ahead; 1–6 without am/pm is afternoon', [
  ['14', '2026-12-09 14:00'],
  ['23', '2026-12-09 23:00'],
  ['0', '2026-12-10 00:00'],
  ['9', '2026-12-10 09:00'],
  ['3', '2026-12-09 15:00'],
  ['at 3', '2026-12-09 15:00'],
  ['@3', '2026-12-09 15:00'],
  ['14:30', '2026-12-09 14:30'],
  ['17:00', '2026-12-09 17:00'],
  ['11:00', '2026-12-10 11:00'],
  ['15.30', '2026-12-09 15:30'],
  ['2pm', '2026-12-09 14:00'],
  ['2 pm', '2026-12-09 14:00'],
  ['2:30pm', '2026-12-09 14:30'],
  ['3 p.m.', '2026-12-09 15:00'],
  ['8am', '2026-12-10 08:00'],
  ['noon', '2026-12-09 12:00'],
  ['midday', '2026-12-09 12:00'],
  ['midnight', '2026-12-10 00:00'],
  ['at noon tomorrow', '2026-12-10 12:00'],
  ['kl 9', '2026-12-10 09:00'],
  ['kl9', '2026-12-10 09:00'],
  ['kl14', '2026-12-09 14:00'],
  ['3p', '2026-12-09 15:00'],
  ['9a', '2026-12-10 09:00'],
  ['3:30p', '2026-12-09 15:30'],
  ['fri 3p', '2026-12-11 15:00'],
  ['around 3', '2026-12-09 15:00'],
  ['at around 3', '2026-12-09 15:00'],
  ['3ish', '2026-12-09 15:00'],
  ['at 3ish', '2026-12-09 15:00'],
  ['~3pm', '2026-12-09 15:00'],
  ['ca 3', '2026-12-09 15:00'],
  ['runt 3', '2026-12-09 15:00'],
  ['vid 3', '2026-12-09 15:00'],
  ['tomorrow around 10', '2026-12-10 10:00'],
  ['kl 14', '2026-12-09 14:00'],
  ['kl. 14', '2026-12-09 14:00'],
  ['klockan 16', '2026-12-09 16:00'],
  ['kl 14.30', '2026-12-09 14:30'],
  ['kl 3 em', '2026-12-09 15:00'],
  ['9 fm', '2026-12-10 09:00'],
  ['halv tre', '2026-12-09 14:30'],
  ['kl halv 3', '2026-12-09 14:30'],
  ['kvart över tre', '2026-12-09 15:15'],
  ['kvart i tre', '2026-12-09 14:45']
])

table('parts of a day: the workday hours', [
  ['tonight', '2026-12-09 18:00'],
  ['this evening', '2026-12-09 18:00'],
  ['tonight at 9', '2026-12-09 21:00'],
  ['tonight 11', '2026-12-09 23:00'],
  ['this afternoon', '2026-12-09 13:00'],
  ['afternoon', '2026-12-09 13:00'],
  ['morning', '2026-12-10 08:00'],
  ['in the morning', '2026-12-10 08:00'],
  ['tomorrow morning', '2026-12-10 08:00'],
  ['tomorrow afternoon', '2026-12-10 13:00'],
  ['tomorrow evening', '2026-12-10 18:00'],
  ['tomorrow night', '2026-12-10 22:00'],
  ['tomorrow at 9 in the morning', '2026-12-10 09:00'],
  ['tomorrow 3', '2026-12-10 15:00'],
  ['tomorrow 14', '2026-12-10 14:00'],
  ['tomorrow lunch', '2026-12-10 12:00'],
  ['lunch', '2026-12-09 12:00'],
  ['after lunch', '2026-12-09 13:00'],
  ['before lunch', '2026-12-10 11:00'],
  ['tomorrow after lunch', '2026-12-10 13:00'],
  ['after work', '2026-12-09 17:00'],
  ['tomorrow', '2026-12-10 08:00'],
  ['tomorrow 3pm', '2026-12-10 15:00'],
  ['tomorrow 08.00', '2026-12-10 08:00'],
  ['imorgon', '2026-12-10 08:00'],
  ['i morgon', '2026-12-10 08:00'],
  ['imorrn', '2026-12-10 08:00'],
  ['imorgon kl 14', '2026-12-10 14:00'],
  ['imorgon bitti', '2026-12-10 08:00'],
  ['imorgon eftermiddag', '2026-12-10 13:00'],
  ['imorgon kväll', '2026-12-10 18:00'],
  ['ikväll', '2026-12-09 18:00'],
  ['ikvall', '2026-12-09 18:00'],
  ['i kväll kl 21', '2026-12-09 21:00'],
  ['i eftermiddag', '2026-12-09 13:00'],
  ['efter lunch', '2026-12-09 13:00'],
  ['idag 15', '2026-12-09 15:00'],
  ['i dag kl 16', '2026-12-09 16:00'],
  ['i natt', '2026-12-09 22:00'],
  ['efter jobbet', '2026-12-09 17:00']
])

table('weekdays: the next one, never today', [
  ['fri', '2026-12-11 08:00'],
  ['friday', '2026-12-11 08:00'],
  ['on friday', '2026-12-11 08:00'],
  ['this friday', '2026-12-11 08:00'],
  ['next fri', '2026-12-18 08:00'],
  ['next monday', '2026-12-14 08:00'],
  ['monday', '2026-12-14 08:00'],
  ['wednesday', '2026-12-16 08:00'],
  ['weds', '2026-12-16 08:00'],
  ['tues', '2026-12-15 08:00'],
  ['thurs', '2026-12-10 08:00'],
  ['on thursday 10', '2026-12-10 10:00'],
  ['thursday 10am', '2026-12-10 10:00'],
  ['tue 15:30', '2026-12-15 15:30'],
  ['fri 15.30', '2026-12-11 15:30'],
  ['fri 9', '2026-12-11 09:00'],
  ['fri-9', '2026-12-11 09:00'],
  ['fri@9', '2026-12-11 09:00'],
  ['fri 3', '2026-12-11 15:00'],
  ['friday afternoon', '2026-12-11 13:00'],
  ['monday at 9:30', '2026-12-14 09:30'],
  ['på fredag', '2026-12-11 08:00'],
  ['pa fredag', '2026-12-11 08:00'],
  ['fredag', '2026-12-11 08:00'],
  ['fredag kl 10', '2026-12-11 10:00'],
  ['fre 9', '2026-12-11 09:00'],
  ['nästa måndag', '2026-12-14 08:00'],
  ['måndag morgon', '2026-12-14 08:00'],
  ['tisdag eftermiddag', '2026-12-15 13:00'],
  ['på torsdag kl 10', '2026-12-10 10:00']
])

table('dates', [
  ['dec 20', '2026-12-20 08:00'],
  ['dec 24', '2026-12-24 08:00'],
  ['december 20', '2026-12-20 08:00'],
  ['20 dec', '2026-12-20 08:00'],
  ['20 december', '2026-12-20 08:00'],
  ['dec 20th', '2026-12-20 08:00'],
  ['20/12', '2026-12-20 08:00'],
  ['2026-12-20', '2026-12-20 08:00'],
  ['2026-12-20 14:00', '2026-12-20 14:00'],
  ['dec 20 2pm', '2026-12-20 14:00'],
  ['20/12 kl 14', '2026-12-20 14:00'],
  ['20 dec kl 14', '2026-12-20 14:00'],
  ['den 20 december', '2026-12-20 08:00'],
  ['jan 3', '2027-01-03 08:00'],
  ['the 3rd', '2027-01-03 08:00'],
  ['3rd', '2027-01-03 08:00'],
  ['on the 15th', '2026-12-15 08:00'],
  ['the 20th at 10', '2026-12-20 10:00'],
  ['the 31st', '2026-12-31 08:00'],
  ['the 9th', '2027-01-09 08:00'],
  ['den 3:e', '2027-01-03 08:00'],
  ['den 15', '2026-12-15 08:00'],
  ['den 15:e kl 9', '2026-12-15 09:00'],
  ['24.12', '2026-12-24 08:00'],
  ['24.12.2026', '2026-12-24 08:00'],
  ['3/1', '2027-03-01 08:00']
])

table(
  'dates in a day-first locale (sv-SE)',
  [
    ['3/1', '2027-01-03 08:00'],
    ['20/12', '2026-12-20 08:00'],
    ['1/2 kl 9', '2027-02-01 09:00']
  ],
  WED,
  { locale: 'sv-SE' }
)

table('dates in a day-first locale (en-GB)', [['3/1', '2027-01-03 08:00']], WED, {
  locale: 'en-GB'
})

/**
 * A date with no year is its next one still ahead: typed on Tue 15 Dec 2026, "jan 11"
 * is 11 Jan 2027, never 2026, and never read as January 2011 (a number after a month
 * is its day, not a two-digit year, also where dates are written day first). A year
 * typed out stays as typed, even if gone: the caller says it has passed.
 */
const DEC15 = new Date(2026, 11, 15, 20, 18) // Tue 2026-12-15 20:18 local
const YEARLESS: Row[] = [
  ['jan 11', '2027-01-11 08:00'],
  ['11 jan', '2027-01-11 08:00'],
  ['january 11', '2027-01-11 08:00'],
  ['january 11th', '2027-01-11 08:00'],
  ['jan 11th', '2027-01-11 08:00'],
  ['11th of january', '2027-01-11 08:00'],
  ['11 januari', '2027-01-11 08:00'],
  ['den 11 januari', '2027-01-11 08:00'],
  ['on jan 11', '2027-01-11 08:00'],
  ['jan 11 at 9', '2027-01-11 09:00'],
  ['jan 11 2pm', '2027-01-11 14:00'],
  ['11 jan kl 9', '2027-01-11 09:00'],
  ['jan 11 9', '2027-01-11 09:00'],
  ['11 jan 9', '2027-01-11 09:00'],
  ['jan 11 3', '2027-01-11 15:00'],
  ['mon jan 11', '2027-01-11 08:00'],
  ['monday 11 jan', '2027-01-11 08:00'],
  ['måndag 11 januari', '2027-01-11 08:00'],
  ['mon 11 jan 9', '2027-01-11 09:00'],
  ['jan 1', '2027-01-01 08:00'],
  ['jan 31', '2027-01-31 08:00'],
  ['dec 1', '2027-12-01 08:00'],
  ['dec 10', '2027-12-10 08:00'],
  ['dec 15', '2027-12-15 08:00'],
  ['dec 16', '2026-12-16 08:00'],
  ['dec 31', '2026-12-31 08:00'],
  ['monday', '2026-12-21 08:00'],
  ['mon', '2026-12-21 08:00'],
  ['måndag', '2026-12-21 08:00'],
  ['tue', '2026-12-22 08:00'],
  ['jan 11 2027', '2027-01-11 08:00'],
  ['jan 11 2026', '2026-01-11 08:00'],
  ['11 january 2026', '2026-01-11 08:00']
]
table(
  'yearless dates: the next one ahead (en-US)',
  [...YEARLESS, ['1/11', '2027-01-11 08:00'], ['12/1', '2027-12-01 08:00']],
  DEC15
)
table(
  'yearless dates: the next one ahead (sv-SE)',
  [
    ...YEARLESS,
    ['11/1', '2027-01-11 08:00'],
    ['11.1', '2027-01-11 08:00'],
    ['1/12', '2027-12-01 08:00']
  ],
  DEC15,
  { locale: 'sv-SE' }
)
table(
  'yearless dates: the next one ahead (en-GB)',
  [...YEARLESS, ['11/1', '2027-01-11 08:00']],
  DEC15,
  { locale: 'en-GB' }
)

table('periods', [
  ['next week', '2026-12-14 08:00'],
  ['next next week', '2026-12-21 08:00'],
  ['week after next', '2026-12-21 08:00'],
  ['the week after next', '2026-12-21 08:00'],
  ['nästa vecka', '2026-12-14 08:00'],
  ['end of day', '2026-12-09 17:00'],
  ['end of the day', '2026-12-09 17:00'],
  ['eod', '2026-12-09 17:00'],
  ['EOD', '2026-12-09 17:00'],
  ['by eod', '2026-12-09 17:00'],
  ['cob', '2026-12-09 17:00'],
  ['close of business', '2026-12-09 17:00'],
  ['eod tomorrow', '2026-12-10 17:00'],
  ['tomorrow eod', '2026-12-10 17:00'],
  ['friday eod', '2026-12-11 17:00'],
  ['slutet av dagen', '2026-12-09 17:00'],
  ['end of week', '2026-12-11 17:00'],
  ['end of the week', '2026-12-11 17:00'],
  ['eow', '2026-12-11 17:00'],
  ['slutet av veckan', '2026-12-11 17:00'],
  ['i slutet av veckan', '2026-12-11 17:00'],
  ['end of next week', '2026-12-18 17:00'],
  ['end of month', '2026-12-31 17:00'],
  ['end of the month', '2026-12-31 17:00'],
  ['eom', '2026-12-31 17:00'],
  ['slutet av månaden', '2026-12-31 17:00'],
  ['end of year', '2026-12-31 17:00'],
  ['next month', '2027-01-01 08:00'],
  ['nästa månad', '2027-01-01 08:00'],
  ['next year', '2027-01-01 08:00'],
  ['in january', '2027-01-01 08:00'],
  ['january', '2027-01-01 08:00'],
  ['jan', '2027-01-01 08:00'],
  ['i januari', '2027-01-01 08:00'],
  ['mid january', '2027-01-15 08:00'],
  ['mid-january', '2027-01-15 08:00'],
  ['mitten av januari', '2027-01-15 08:00'],
  ['start of february', '2027-02-01 08:00'],
  ['början av februari', '2027-02-01 08:00'],
  ['end of january', '2027-01-29 17:00'],
  ['slutet av januari', '2027-01-29 17:00'],
  ['this weekend', '2026-12-12 08:00'],
  ['weekend', '2026-12-12 08:00'],
  ['i helgen', '2026-12-12 08:00'],
  ['next weekend', '2026-12-19 08:00'],
  ['christmas', '2026-12-25 08:00'],
  ['xmas', '2026-12-25 08:00'],
  ['christmas eve', '2026-12-24 08:00'],
  ['julafton', '2026-12-24 08:00'],
  ['after christmas', '2026-12-28 08:00'],
  ['after xmas', '2026-12-28 08:00'],
  ['efter jul', '2026-12-28 08:00'],
  ['efter julen', '2026-12-28 08:00'],
  ['before christmas', '2026-12-23 08:00'],
  ['innan jul', '2026-12-23 08:00'],
  ["new year's eve", '2026-12-31 08:00'],
  ['nyårsafton', '2026-12-31 08:00'],
  ['new year', '2027-01-01 08:00'],
  ['after new year', '2027-01-04 08:00'],
  ['efter nyår', '2027-01-04 08:00'],
  ['easter', '2027-03-28 08:00'],
  ['påsk', '2027-03-28 08:00'],
  ['after easter', '2027-03-30 08:00'],
  ['midsummer', '2027-06-25 08:00'],
  ['midsommar', '2027-06-25 08:00']
])

table('typos and abbreviations', [
  ['tomorow', '2026-12-10 08:00'],
  ['tommorow', '2026-12-10 08:00'],
  ['tomorrw', '2026-12-10 08:00'],
  ['tommorrow', '2026-12-10 08:00'],
  ['tmrw', '2026-12-10 08:00'],
  ['tmr', '2026-12-10 08:00'],
  ['2moro', '2026-12-10 08:00'],
  ['Tomorrow', '2026-12-10 08:00'],
  ['TOMORROW 3PM', '2026-12-10 15:00'],
  ['tomorrow.', '2026-12-10 08:00'],
  ['fridy', '2026-12-11 08:00'],
  ['firday', '2026-12-11 08:00'],
  ['fridya', '2026-12-11 08:00'],
  ['wendesday', '2026-12-16 08:00'],
  ['thrusday', '2026-12-10 08:00'],
  ['nxt week', '2026-12-14 08:00'],
  ['next wk', '2026-12-14 08:00'],
  ['next w', '2026-12-14 08:00'],
  ['in 20 mintues', '2026-12-09 11:40'],
  ['in 2 hourss', '2026-12-09 13:20'],
  ['2 hr', '2026-12-09 13:20'],
  ['tonite', '2026-12-09 18:00'],
  ['mornign', '2026-12-10 08:00'],
  ['tomorrow afternon', '2026-12-10 13:00'],
  ['decmber 20', '2026-12-20 08:00'],
  ['imorgn', '2026-12-10 08:00'],
  ['fredga', '2026-12-11 08:00'],
  ['eftermidag', '2026-12-09 13:00'],
  ['tisdga', '2026-12-15 08:00']
])

table('typos: short words, where the words around them say what they are', [
  ['in 2 dasy', '2026-12-11 08:00'],
  ['2dyas', '2026-12-11 08:00'],
  ['in 2 housr', '2026-12-09 13:20'],
  ['2 hous', '2026-12-09 13:20'],
  ['1 huor', '2026-12-09 12:20'],
  ['in an huor', '2026-12-09 12:20'],
  ['20 minuts', '2026-12-09 11:40'],
  ['in 5 mni', '2026-12-09 11:25'],
  ['3 weesk', '2026-12-30 08:00'],
  ['in 3 weks', '2026-12-30 08:00'],
  ['in a wek', '2026-12-16 08:00'],
  ['in a moth', '2027-01-09 08:00'],
  ['in tow hours', '2026-12-09 13:20'],
  ['in fuor hours', '2026-12-09 15:20'],
  ['in thre days', '2026-12-12 08:00'],
  ['nxt wek', '2026-12-14 08:00'],
  ['next weel', '2026-12-14 08:00'],
  ['nex week', '2026-12-14 08:00'],
  ['netx week', '2026-12-14 08:00'],
  ['nect week', '2026-12-14 08:00'],
  ['next mnth', '2027-01-01 08:00'],
  ['nex weekend', '2026-12-19 08:00'],
  ['end of dya', '2026-12-09 17:00'],
  ['end of teh day', '2026-12-09 17:00'],
  ['ned of week', '2026-12-11 17:00'],
  ['end of moth', '2026-12-31 17:00'],
  ['eodd', '2026-12-09 17:00'],
  ['tody 15', '2026-12-09 15:00'],
  ['tday 15', '2026-12-09 15:00'],
  ['fir', '2026-12-11 08:00'],
  ['frii 9', '2026-12-11 09:00'],
  ['satday', '2026-12-12 08:00'],
  ['lnch', '2026-12-09 12:00'],
  ['aftr luch', '2026-12-09 13:00'],
  ['midnite', '2026-12-10 00:00'],
  ['after estaer', '2027-03-30 08:00'],
  ['new yera', '2027-01-01 08:00'],
  ['3 jna', '2027-01-03 08:00'],
  ['arund 3', '2026-12-09 15:00'],
  ['3 pn', '2026-12-09 15:00'],
  ['3pmm', '2026-12-09 15:00'],
  ['3ppm', '2026-12-09 15:00'],
  ['9 a m', '2026-12-10 09:00'],
  ['om 2 dgar', '2026-12-11 08:00'],
  ['om 2 timmr', '2026-12-09 13:20'],
  ['om en timma', '2026-12-09 12:20'],
  ['om en mnad', '2027-01-09 08:00'],
  ['slutet av månden', '2026-12-31 17:00'],
  ['kl nioo', '2026-12-10 09:00'],
  ['nästa veka', '2026-12-14 08:00'],
  ['näst vecka', '2026-12-14 08:00'],
  ['tidag', '2026-12-15 08:00'],
  ['i kväl', '2026-12-09 18:00'],
  ['imorn', '2026-12-10 08:00'],
  ['efter luch', '2026-12-09 13:00']
])

table('half typed: a word is known as soon as it can only be one', [
  ['tom', '2026-12-10 08:00'],
  ['tomo', '2026-12-10 08:00'],
  ['tomor 9', '2026-12-10 09:00'],
  ['toni', '2026-12-09 18:00'],
  ['mo', '2026-12-14 08:00'],
  ['th 9', '2026-12-10 09:00'],
  ['mond', '2026-12-14 08:00'],
  ['wedn', '2026-12-16 08:00'],
  ['febr 3', '2027-02-03 08:00'],
  ['chris', '2026-12-25 08:00'],
  ['fred', '2026-12-11 08:00']
])

table('spaces missing, or one too many', [
  ['nextweek', '2026-12-14 08:00'],
  ['tomorrowmorning', '2026-12-10 08:00'],
  ['afterlunch', '2026-12-09 13:00'],
  ['endof day', '2026-12-09 17:00'],
  ['tomorrow9', '2026-12-10 09:00'],
  ['tomorrow at9', '2026-12-10 09:00'],
  ['fri9', '2026-12-11 09:00'],
  ['in2hours', '2026-12-09 13:20'],
  ['dec20', '2026-12-20 08:00'],
  ['jan3', '2027-01-03 08:00'],
  ['to morrow', '2026-12-10 08:00'],
  ['to morow 9', '2026-12-10 09:00'],
  ['week end', '2026-12-12 08:00'],
  ['x mas', '2026-12-25 08:00'],
  ['15 th', '2026-12-15 08:00'],
  ['halvnio', '2026-12-10 08:30'],
  ['2morow', '2026-12-10 08:00'],
  ['2night', '2026-12-09 18:00']
])
table(
  'a day glued to its month, where dates are day first (en-SE)',
  [
    ['dec20', '2026-12-20 08:00'],
    ['jan3', '2027-01-03 08:00'],
    ['jul 3', '2027-07-03 08:00'],
    ['3 jul', '2027-07-03 08:00'],
    ['jul', '2026-12-24 08:00']
  ],
  WED,
  { locale: 'en-SE' }
)

table('numbers and clock times in words', [
  ['nine', '2026-12-10 09:00'],
  ['three pm', '2026-12-09 15:00'],
  ['fri nine', '2026-12-11 09:00'],
  ['friday nine am', '2026-12-11 09:00'],
  ['fifteen minutes', '2026-12-09 11:35'],
  ['in thirty minutes', '2026-12-09 11:50'],
  ['in twenty five minutes', '2026-12-09 11:45'],
  ['in forty-five min', '2026-12-09 12:05'],
  ['kl sjutton', '2026-12-09 17:00'],
  ['om tjugofem minuter', '2026-12-09 11:45'],
  ['half past 3', '2026-12-09 15:30'],
  ['half past three', '2026-12-09 15:30'],
  ['half 3', '2026-12-09 15:30'],
  ['quarter past 3', '2026-12-09 15:15'],
  ['quarter to 3', '2026-12-09 14:45'],
  ['ten to three', '2026-12-09 14:50'],
  ['10 past 3', '2026-12-09 15:10'],
  ['tio i tre', '2026-12-09 14:50'],
  ['fem över tre', '2026-12-09 15:05'],
  ['3 o clock', '2026-12-09 15:00'],
  ['1430', '2026-12-09 14:30'],
  ['930', '2026-12-10 09:30'],
  ['14 30', '2026-12-09 14:30'],
  ['14;30', '2026-12-09 14:30'],
  ['kl 1430', '2026-12-09 14:30'],
  ['fri 1430', '2026-12-11 14:30'],
  ['2 30pm', '2026-12-09 14:30'],
  ['in 30', '2026-12-09 11:50'],
  ['om 20', '2026-12-09 11:40']
])

table('words around a day that change it', [
  ['9 tomorrow', '2026-12-10 09:00'],
  ['3 fri', '2026-12-11 15:00'],
  ['tomorrow pm', '2026-12-10 13:00'],
  ['fri am', '2026-12-11 08:00'],
  ['tmrw eve', '2026-12-10 18:00'],
  ['this eve', '2026-12-09 18:00'],
  ['later today', '2026-12-09 16:00'],
  ['day after tomorrow', '2026-12-11 08:00'],
  ['the day after tmrw at 9', '2026-12-11 09:00'],
  ['after the weekend', '2026-12-14 08:00'],
  ['efter helgen', '2026-12-14 08:00'],
  ['before the weekend', '2026-12-11 08:00'],
  ['next week friday', '2026-12-18 08:00'],
  ['next week fri 9', '2026-12-18 09:00'],
  ['a week from friday', '2026-12-18 08:00'],
  ['a week from today', '2026-12-16 08:00'],
  ['early next week', '2026-12-14 08:00'],
  ['start of next week', '2026-12-14 08:00'],
  ['late next week', '2026-12-17 08:00'],
  ['3 mon', '2027-03-09 08:00'],
  ['mid next week', '2026-12-16 08:00'],
  ['start of next month', '2027-01-01 08:00'],
  ['end of next month', '2027-01-29 17:00'],
  ['om 3 mån', '2027-03-09 08:00'],
  ['om ett halvår', '2027-06-09 08:00'],
  ['in a fortnight', '2026-12-23 08:00'],
  ['2 yrs', '2028-12-09 08:00']
])

table('forgiving, not guessing: ordinary words are no time', [
  ['moth', null],
  ['thread', null],
  ['tree', null],
  ['warning', null],
  ['remember', null],
  ['right', null],
  ['note', null],
  ['form', null],
  ['tom replies', null],
  ['house', null],
  ['call mom', null],
  ['send mail', null],
  ['some time', null],
  ['more', null],
  ['never', null],
  ['maybe', null],
  ['todo', null],
  ['in a bit', null],
  ['in a while', null],
  ['in a sec', null],
  ['for', null],
  ['week', null]
])

describe('around the clock', () => {
  const FRI_EVENING = new Date(2026, 11, 11, 18, 0) // Fri 18:00
  const SAT = new Date(2026, 11, 12, 10, 0)
  const NIGHT = new Date(2026, 11, 9, 2, 0) // Wed 02:00
  const MIDAFTERNOON = new Date(2026, 11, 9, 15, 0)

  it.each([
    ['eod', FRI_EVENING, '2026-12-14 17:00'], // next workday's end
    ['end of week', FRI_EVENING, '2026-12-18 17:00'],
    ['friday', FRI_EVENING, '2026-12-18 08:00'],
    ['next week', SAT, '2026-12-14 08:00'],
    ['morning', NIGHT, '2026-12-09 08:00'],
    ['tomorrow', NIGHT, '2026-12-10 08:00'],
    ['afternoon', MIDAFTERNOON, '2026-12-10 13:00'],
    ['lunch', MIDAFTERNOON, '2026-12-10 12:00'],
    ['3', MIDAFTERNOON, '2026-12-10 15:00'],
    ['4', MIDAFTERNOON, '2026-12-09 16:00']
  ])('%j at %s → %s', (typed, now, expected) => {
    expect(at(typed, now)).toBe(expected)
  })

  it('a named time already gone stays in the past (the dialog refuses it)', () => {
    for (const typed of ['yesterday', 'this morning', 'today 9', '2026-12-01']) {
      const d = parseSnoozeText(typed, WED, { locale: 'en-US' })
      expect(d && d.getTime() < WED.getTime(), typed).toBe(true)
    }
  })

  it('the workday hours come from the options', () => {
    const workday = { start: 7, lunch: 11, end: 16, evening: 19, night: 23 }
    const opts = { locale: 'en-US', workday }
    expect(at('tomorrow', WED, opts)).toBe('2026-12-10 07:00')
    expect(at('tomorrow morning', WED, opts)).toBe('2026-12-10 07:00')
    expect(at('after lunch', WED, opts)).toBe('2026-12-09 12:00')
    expect(at('eod', WED, opts)).toBe('2026-12-09 16:00')
    expect(at('tonight', WED, opts)).toBe('2026-12-09 19:00')
  })

  it('with no locale given, uses the runtime’s', () => {
    expect(parseSnoozeText('tomorrow', WED)).toEqual(new Date(2026, 11, 10, 8, 0))
  })

  it('with no locale given, the app-wide formatting locale decides the date order', () => {
    try {
      setDateLocale('en-SE')
      expect(show(parseSnoozeText('3/1', WED))).toBe('2027-01-03 08:00')
      setDateLocale('en-US')
      expect(show(parseSnoozeText('3/1', WED))).toBe('2027-03-01 08:00')
    } finally {
      setDateLocale(undefined)
    }
  })
})

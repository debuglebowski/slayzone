/**
 * Typed snooze text, made plain for the parser (`snooze-text.ts`): lowercase, no
 * diacritics or stray punctuation, typos mended (`snooze-text-typos.ts`), abbreviations
 * and numbers spelled one way, and Swedish said in English ("imorgon kl 14" → "tomorrow
 * at 14", "om en halvtimme" → "in 30 minutes", "kvart i tre" → "2:45"). The result is
 * what chrono-node and the parser's own rules read; nothing here decides a time.
 */
import { mendTypos } from './snooze-text-typos'
import {
  DAY_WORD_PATTERN,
  EN_TENS,
  MONTH_PATTERN,
  NUMBERS,
  WEEKDAY_PATTERN,
  WORDS
} from './snooze-text-words'

/** The hour before `hour` on a clock face: "quarter to 1" is 12:45. */
const hourBefore = (hour: string): number => (Number(hour) === 1 ? 12 : (Number(hour) + 23) % 24)
/** Not a clock hour when a length of time follows: "5 to 10 minutes". */
const NO_UNIT = '(?![\\d:.]| ?(?:min|m\\b|h\\b|hour|timm|tim\\b|da[gy]|d\\b|week|veck))'
const two = (n: number): string => String(n).padStart(2, '0')

/**
 * Swedish phrases, in order (each on what the ones before left): multi-word forms and
 * the clock ("halv tre" is 2:30, "kvart i tre" 2:45). Before `WORDS`.
 */
type Phrase = [RegExp, string | ((...m: string[]) => string)]
const SV_PHRASES: Phrase[] = [
  // Swedish days and parts of a day.
  [/\bi overmorgon\b/g, 'in 2 days'],
  [/\bi (?:morgon|morron|morrn)\b/g, 'tomorrow'],
  [/\bi dag\b/g, 'today'],
  [/\bi gar\b/g, 'yesterday'],
  [/\bi kvall\b/g, 'tonight'],
  [/\bi ?natt\b/g, 'today night'],
  [/\bi eftermiddag\b/g, 'this afternoon'],
  [/\bi (?:formiddag|morse)\b/g, 'this morning'],
  [/\b(?:i|till|denna|den har) helgen?\b/g, 'this weekend'],
  [/\bnasta helg(?:en)?\b/g, 'next weekend'],
  [/\b(?:i )?slutet (?:av|pa)\b/g, 'end of'],
  [/\b(?:i )?borjan (?:av|pa)\b/g, 'start of'],
  [/\b(?:i )?mitten (?:av|pa)\b/g, 'mid'],
  [/\bdagens slut\b/g, 'eod'],
  [/\bveckans slut\b/g, 'end of week'],
  [/\bmanadens slut\b/g, 'end of month'],
  [/\bannandag(?:en)?(?: jul)?\b/g, 'boxing day'],
  // July, beside a number: "jul 3" is no Christmas.
  [/\bjul (?=\d)/g, 'july '],
  [/(\d(?:st|nd|rd|th)?) jul\b/g, '$1 july'],
  // Swedish durations.
  [/\b(?:en|1) och en halv (?:timme|timmar)\b/g, '90 minutes'],
  [/\b(\d+) och en halv (?:timme|timmar)\b/g, (_, n) => `${n}.5 hours`],
  [/\b(?:en )?halv ?timme\b/g, '30 minutes'],
  [/\b3 kvart\b/g, '45 minutes'],
  [/\b(?:ett )?par\b/g, '2'],
  [/\bnagra\b/g, 'a few'],
  [/\b(?:ett )?halvar\b/g, '6 months'],
  [/\b(\d+|en) man\b/g, (_, n) => `${n === 'en' ? 1 : n} months`],
  // Swedish clock: "halv 3" is half way to three.
  [/\b(halv|kvart over|kvart i|kl|klockan|vid) (?:en|ett)\b/g, '$1 1'],
  [/\bhalv (\d{1,2})\b/g, (_, h) => `${hourBefore(h)}:30`],
  [/\bkvart over (\d{1,2})\b/g, (_, h) => `${h}:15`],
  [/\bkvart i (\d{1,2})\b/g, (_, h) => `${hourBefore(h)}:45`],
  [
    new RegExp(`\\b(5|10|20|25) over (\\d{1,2})\\b${NO_UNIT}`, 'g'),
    (_, m, h) => `${h}:${two(Number(m))}`
  ],
  [
    new RegExp(`\\b(5|10|20|25) i (\\d{1,2})\\b${NO_UNIT}`, 'g'),
    (_, m, h) => `${hourBefore(h)}:${two(60 - Number(m))}`
  ],
  [/\ben kvart\b/g, '15 minutes'],
  [/\b(?:en|ett) (?=(?:minut|timm|tim|dag|veck|manad|ar)\w*\b)/g, '1 '],
  [/\b(\d+) ar\b/g, '$1 years'],
  [/\b(\d+) ?v\b/g, '$1w']
]

/** English idioms the parser reads as one token ("end of day" → "eod"), after `WORDS`. */
const EN_PHRASES: Phrase[] = [
  // Half typed: "next w" on the way to "next week" is already next week.
  [/\bnext w$/g, 'next week'],
  [/\b(?:(?:the )?week after next|next next week)\b/g, 'week after next'],
  // English durations.
  [/\b(?:an?|one|1) hours? and (?:a )?half\b/g, '90 minutes'],
  [/\b(?:an?|one|1) and a half hours?\b/g, '90 minutes'],
  [/\b(\d+) and a half hours?\b/g, (_, n) => `${n}.5 hours`],
  [/\b(\d+) hours? and (?:a )?half\b/g, (_, n) => `${n}.5 hours`],
  [/\bhalf (?:an )?hour\b/g, '30 minutes'],
  [/\b(?:a )?quarter (?:of an )?hour\b/g, '15 minutes'],
  [/\b(?:a )?fortnight\b/g, '2 weeks'],
  // The clock: "half past 3", "half 3", "quarter to 3", "10 past 3".
  [/\bhalf (?:past )?(\d{1,2})\b/g, (_, h) => `${h}:30`],
  [/\b(?:a )?quarter (?:past|after) (\d{1,2})\b/g, (_, h) => `${h}:15`],
  [/\b(?:a )?quarter (?:to|till|before) (\d{1,2})\b/g, (_, h) => `${hourBefore(h)}:45`],
  [
    new RegExp(`\\b(5|10|20|25) past (\\d{1,2})\\b${NO_UNIT}`, 'g'),
    (_, m, h) => `${h}:${two(Number(m))}`
  ],
  [
    new RegExp(`\\b(5|10|20|25) to (\\d{1,2})\\b${NO_UNIT}`, 'g'),
    (_, m, h) => `${hourBefore(h)}:${two(60 - Number(m))}`
  ],
  // "14 30", "1430", "fri 930".
  [/(^|\bat )([01]?\d|2[0-3]) ([0-5]\d)(?=(?: ?[ap]m)?$)/g, '$1$2:$3'],
  [new RegExp(`(^|\\b(?:at|${DAY_WORD_PATTERN}) )([01]?\\d|2[0-3])([0-5]\\d)$`, 'g'), '$1$2:$3'],
  // Parts of a day.
  [/(?<!christmas |years? )\beve\b/g, 'evening'],
  [/\bnew year eve\b/g, 'new years eve'],
  [/(?<!\d ?)\bam\b/g, 'morning'],
  [/(?<!\d ?)\bpm\b/g, 'afternoon'],
  // Days said by the ones beside them.
  [/\b(?:the )?day after tomorrow\b/g, 'in 2 days'],
  [/\bafter (?:the |this )?weekend\b/g, 'monday'],
  [/\bbefore (?:the |this )?weekend\b/g, 'friday'],
  [new RegExp(`\\bnext week (?:on )?(${WEEKDAY_PATTERN})\\b`, 'g'), '$1 next week'],
  [/\b(?:start|beginning|early)(?: of| in)? (?:the )?next (week|month)\b/g, 'next $1'],
  [/\b(?:mid|middle)(?: of)? (?:the )?next week\b/g, 'wednesday next week'],
  [/\blate next week\b/g, 'thursday next week'],
  // Ends of things.
  [/\b(?:close|end) of business\b/g, 'eod'],
  [/\bend (?:of )?(?:the |this |to)?(?:work ?)?day\b/g, 'eod'],
  [/\b(?:cob|eob)\b/g, 'eod'],
  [/\bafter work\b/g, 'eod'],
  [/\bend of next week\b/g, 'next friday eod'],
  [/\b(?:end of (?:the |this )?week|eow)\b/g, 'friday eod'],
  [/\bend of (?:the |this )?month\b/g, 'eom'],
  [/\bend of (?:the |this )?year\b/g, 'eoy'],
  [new RegExp(`\\b(?:start|beginning|early) (?:of )?(${MONTH_PATTERN})\\b`, 'g'), '$1 1'],
  [new RegExp(`\\b(?:mid|middle of) (${MONTH_PATTERN})\\b`, 'g'), '$1 15'],
  // Words that add nothing to a time.
  [/\b(?:by|until|till|tills|oclock|remind me|snooze)\b/g, ' ']
]

const replaceAll = (text: string, phrases: Phrase[]): string =>
  phrases.reduce(
    (s, [pattern, replacement]) =>
      s.replace(pattern, replacement as (substring: string, ...args: string[]) => string),
    text
  )

const mapWords = (text: string, map: (word: string) => string): string =>
  text.replace(/[a-z0-9]+/g, (word) => map(word))

/** Vague words that are the whole text, and how long they are. */
const VAGUE: Record<string, string> = {
  asap: 'in 30 minutes',
  'as soon as possible': 'in 30 minutes',
  soon: 'in 1 hour',
  later: 'in 3 hours'
}

/** Half-typed or two-letter weekdays, alone or before a time: "mo", "th 9". */
const TWO_LETTER_DAYS: Record<string, string> = {
  mo: 'monday',
  tu: 'tuesday',
  we: 'wednesday',
  th: 'thursday',
  fr: 'friday',
  sa: 'saturday',
  su: 'sunday'
}

/** Lowercase, no diacritics, punctuation that says nothing gone; signs that do, in words. */
function plainText(text: string): string {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .trim()
      .replace(/\b([ap])\.m\.?/g, '$1m')
      .replace(/['’‘`]/g, '')
      .replace(/\bx-mas\b/g, 'xmas')
      .replace(/([a-z])-(?=[a-z\d])/g, '$1 ')
      .replace(/(\d),(\d)/g, '$1.$2')
      .replace(/\b(\d{1,2}):[ea]\b/g, '$1th')
      .replace(/\bkl\./g, 'kl')
      .replace(/@/g, ' at ')
      .replace(/[!?;,"()~]/g, ' ')
      // "3p" → "3pm", "3 pn" → "3pm", "9 a m" → "9am", "20 mn" → "20 min", "3ish" → "3".
      .replace(/(\d)([ap])\b/g, '$1$2m')
      .replace(/(\d)\s*(?:p m|pn|om|ppm|pmm)\b/g, '$1pm')
      .replace(/(\d)\s*(?:a m|sm|aam|amm)\b/g, '$1am')
      .replace(/(\d)\s*mn\b/g, '$1 min')
      .replace(/(\d)\s*ish\b/g, '$1')
      .replace(/\bo ?clock\b/g, ' ')
      // "24-12" is "24/12".
      .replace(/^(\d{1,2})-(\d{1,2})(?=\s|$)/, '$1/$2')
      .replace(/\.(?=\s|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/** "twenty five" → "25", then each number word its digits. */
const readNumbers = (text: string): string =>
  mapWords(
    text.replace(
      new RegExp(
        `\\b(${EN_TENS.join('|')}) (one|two|three|four|five|six|seven|eight|nine)\\b`,
        'g'
      ),
      (_, tens: string, ones: string) => String(Number(NUMBERS[tens]) + Number(NUMBERS[ones]))
    ),
    (w) => NUMBERS[w] ?? w
  )

/** Each step's text, first to last: what the parser reads is the last. */
export interface SnoozeTextSteps {
  plain: string
  /** Spelling and spacing mended. */
  mended: string
  /** One English: numbers, abbreviations, Swedish, idioms. */
  english: string
}

/** `text` made plain, step by step. */
export function snoozeTextSteps(text: string): SnoozeTextSteps {
  const plain = plainText(text)
  const mended = mendTypos(plain)
  let s = mended
    // Roughly a time is that time: "around 3", "ca 3", "runt 3", "ungefär 3".
    .replace(/\b(?:around|about|approx(?:imately)?|circa|ca|runt|ungefar|omkring)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^((?:on|next|this) )?(mo|tu|we|th|fr|sa|su)(?=$| (?:at |kl )?\d)/,
      (_, which: string | undefined, day: string) => `${which ?? ''}${TWO_LETTER_DAYS[day]}`
    )
  s = readNumbers(s)
  s = replaceAll(s, SV_PHRASES)
  s = mapWords(s, (w) => WORDS[w] ?? w)
  s = replaceAll(s, EN_PHRASES)
  s = s.replace(/\s+/g, ' ').trim()
  // "in 30": minutes, from 5 up (fewer is on the way to "in 2 days").
  s = s.replace(/^(?:in |\+ ?)([5-9]|\d{2,3})$/, 'in $1 minutes')
  return { plain, mended, english: VAGUE[s] ?? s }
}

/** `text` as the parser reads it; '' when nothing is left. */
export const normalizeSnoozeText = (text: string): string => snoozeTextSteps(text).english

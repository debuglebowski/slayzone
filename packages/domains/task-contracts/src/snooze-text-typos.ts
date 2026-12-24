/**
 * Spelling, mended before a typed snooze is read: "tomorow", "in 2 dasy", "nextweek",
 * "dec20", "tomo" on the way to "tomorrow".
 *
 * A word is compared to the words it could be, and how many depends on what stands beside
 * it: after a number or "a" only lengths of time ("2 dasy" → days), before one only
 * numbers ("tow hours" → two), anywhere else every known word, more strictly. Only a
 * single closest meaning counts: a tie is a guess, and the word is left as typed.
 */
import {
  isKnownWord,
  NUMBERS,
  SHORT_NAMES,
  TIME_NAMES,
  UNITS,
  VOCABULARY,
  WORDS
} from './snooze-text-words'

/** Cost of one slip, in tenths of a plain wrong letter: likelier slips cost less. */
const COST = {
  /** A letter doubled or not ("tommorow", "wek"). */
  doubled: 5,
  /** Two neighbours swapped ("firday"). */
  swapped: 7,
  /** The key beside the right one ("nect"). */
  nearKey: 8,
  /** A letter missing or extra ("mnday"). */
  missing: 8,
  wrong: 10,
  /** On top: the first letter is rarely the wrong one. */
  firstLetter: 3
}

/** The cost a word may be off by, by its length: short ones are easy to land on by accident. */
const allowed = (length: number): number =>
  length >= 7 ? 18 : length === 6 ? 16 : length === 5 ? 12 : length === 4 ? 8 : 0
/** Where the words around leave few candidates, one likely slip in any length. */
const ALLOWED_IN_PLACE = 10

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']
const KEYS = new Map(
  KEY_ROWS.flatMap((row, y) => [...row].map((key, x) => [key, [x + y * 0.4, y]] as const))
)
function areNeighbourKeys(a: string, b: string): boolean {
  const [p, q] = [KEYS.get(a), KEYS.get(b)]
  return !!p && !!q && Math.abs(p[1] - q[1]) <= 1 && Math.abs(p[0] - q[0]) <= 1
}

/** How far `typed` is from `word`, by `COST`. */
function distance(typed: string, word: string): number {
  const d: number[][] = [[0]]
  const extra = (s: string, i: number): number =>
    s[i - 1] === s[i - 2] ? COST.doubled : COST.missing
  for (let i = 1; i <= typed.length; i++) d.push([d[i - 1][0] + extra(typed, i)])
  for (let j = 1; j <= word.length; j++) d[0].push(d[0][j - 1] + extra(word, j))
  for (let i = 1; i <= typed.length; i++) {
    for (let j = 1; j <= word.length; j++) {
      const [a, b] = [typed[i - 1], word[j - 1]]
      const change = a === b ? 0 : areNeighbourKeys(a, b) ? COST.nearKey : COST.wrong
      let best = Math.min(
        d[i - 1][j - 1] + change,
        d[i - 1][j] + extra(typed, i),
        d[i][j - 1] + extra(word, j)
      )
      if (i > 1 && j > 1 && a !== b && a === word[j - 2] && typed[i - 2] === b)
        best = Math.min(best, d[i - 2][j - 2] + COST.swapped)
      d[i].push(best)
    }
  }
  return d[typed.length][word.length] + (typed[0] === word[0] ? 0 : COST.firstLetter)
}

/** What a word means, one spelling for all its forms: "timmar", "hrs" and "hours" are "hour". */
function meaning(word: string): string {
  const plain = NUMBERS[word] ?? WORDS[word] ?? word
  if (!UNITS.includes(word)) return plain
  const singular = (WORDS[plain] ?? plain).replace(/s$/, '')
  return singular === 'min' ? 'minute' : singular
}

/** The one of `words` that `typed` is a slip of, at most `limit` off; null when none or a tie. */
function closest(typed: string, words: Iterable<string>, limit: number): string | null {
  let best: string[] = []
  let bestCost = limit
  for (const word of words) {
    // Each letter of difference in length costs at least a doubled one.
    if (Math.abs(word.length - typed.length) * COST.doubled > limit) continue
    const cost = distance(typed, word)
    if (cost < bestCost) best = [word]
    else if (cost === bestCost) best.push(word)
    bestCost = Math.min(bestCost, cost)
  }
  return new Set(best.map(meaning)).size === 1 ? best[0] : null
}

const LETTERS = /^[a-z]+$/
const isNumber = (token: string | undefined): boolean =>
  !!token && (/^\+?\d+(?:\.\d+)?$/.test(token) || token in NUMBERS)

const NUMBER_WORDS = Object.keys(NUMBERS)
/**
 * The words a typo may become anywhere. Not the short ones, too easy to land on, nor
 * numbers: "thread" is no "three" unless a clock or a length of time stands beside it.
 */
const ANYWHERE = [...VOCABULARY].filter((w) => w.length >= 4 && LETTERS.test(w) && !(w in NUMBERS))
const PERIODS = [...UNITS, ...TIME_NAMES]
const PARTS_OF = 'end start beginning middle slutet borjan mitten'.split(' ')
/** Before one length of time: "in a wek", "om en timm". */
const ONE = new Set('a an en ett few couple par nagra half halv'.split(' '))
/** Before a day or a period: "next wek", "end of dya". */
const WHICH = new Set('next nxt nex nasta kommande this denna last the teh of av pa'.split(' '))

/** Before a clock time: "at nien", "kl nioo". */
const AT = new Set('at kl klockan vid halv'.split(' '))

/** `word` as its neighbours show it ("2 dasy", "tow hours", "ned of", "next wek"), or null. */
function mendInPlace(word: string, before?: string, after?: string): string | null {
  if (word.length < 2) return null
  const mend = (words: string[]): string | null => closest(word, words, ALLOWED_IN_PLACE)
  if (isNumber(before)) return mend([...UNITS, ...SHORT_NAMES])
  if (before && ONE.has(before)) return mend(UNITS)
  if (before && AT.has(before) && word.length >= 3) return mend(NUMBER_WORDS)
  if (after === 'of' || after === 'av') return mend(PARTS_OF)
  if (before && WHICH.has(before)) return mend(PERIODS)
  if (after && word.length >= 3 && (UNITS.includes(after) || closest(after, UNITS, COST.missing)))
    return mend(NUMBER_WORDS)
  return null
}

/** `word` as a slip of any known word, or null. */
function mendAnywhere(word: string): string | null {
  if (word.length > 3) {
    const known = closest(word, ANYWHERE, allowed(word.length))
    if (known) return known
  }
  // "frii", "eodd": a key held too long on a word too short for that.
  const single = word.replace(/(.)\1+/g, '$1')
  if (single !== word && single.length >= 3 && VOCABULARY.has(single) && !(single in NUMBERS))
    return single
  return word.length === 3 ? closest(word, SHORT_NAMES, COST.swapped) : null
}

/** The one day, month or part of a day `word` can still become as it is typed ("tomo"). */
function finish(word: string): string | null {
  if (word.length < 3 || isKnownWord(word)) return null
  const ends = TIME_NAMES.filter((name) => name.startsWith(word))
  return new Set(ends.map(meaning)).size === 1 ? ends[0] : null
}

/** "nextweek" → "next week", "endof" → "end of": two known words in one; null when not. */
function splitJoined(word: string): string | null {
  for (let i = 3; i <= word.length - 2; i++) {
    const [head, tail] = [word.slice(0, i), word.slice(i)]
    if ((tail.length >= 3 || tail === 'of') && VOCABULARY.has(head) && VOCABULARY.has(tail))
      return `${head} ${tail}`
  }
  return null
}

const TO_DAYS = ['tomorrow', 'today', 'tonight']

/** Spaces put right: "dec20", "in2hours", "nextweek", "to morrow", "week end", "2night". */
function mendSpaces(text: string): string {
  return text
    .replace(/\b2([a-z]{4,})\b/g, (all, rest: string) =>
      all in WORDS
        ? all
        : (closest(`to${rest}`, ['tomorrow', 'tonight'], allowed(rest.length + 2)) ?? all)
    )
    .replace(/(\d)([a-z]{3,})/g, (all, digit: string, word: string) =>
      all in WORDS ? all : `${digit} ${word}`
    )
    .replace(/\b([a-z]{2,})(?=\d)/g, '$1 ')
    .replace(/(\d) (st|nd|rd|th)\b/g, '$1$2')
    .replace(/\bto ([a-z]{3,})\b/g, (all, rest: string) =>
      rest in NUMBERS ? all : (closest(`to${rest}`, TO_DAYS, allowed(rest.length + 2)) ?? all)
    )
    .replace(/\bweek end\b/g, 'weekend')
    .replace(/\bafter noon\b/g, 'afternoon')
    .replace(/\bmid (night|day)\b/g, 'mid$1')
    .replace(/\bx mas\b/g, 'xmas')
    .replace(/[a-z]{5,}/g, (word) =>
      isKnownWord(word) || mendAnywhere(word) ? word : (splitJoined(word) ?? word)
    )
}

/** `text` (lowercase, no diacritics) with its spelling and spacing mended. */
export function mendTypos(text: string): string {
  const typed = mendSpaces(text).split(/\s+/).filter(Boolean)
  const mended: string[] = []
  for (const [i, word] of typed.entries()) {
    const isWord = LETTERS.test(word) && !VOCABULARY.has(word)
    mended.push(
      (isWord &&
        (mendInPlace(word, mended[i - 1], typed[i + 1]) ??
          (isKnownWord(word) ? null : mendAnywhere(word)))) ||
        word
    )
  }
  // A half-typed word is finished only among words of time: "tom 9", not "tom replies".
  const isOfTime = (word: string): boolean =>
    !LETTERS.test(word) || VOCABULARY.has(word) || finish(word) !== null
  return mended.every(isOfTime) ? mended.map((w) => finish(w) ?? w).join(' ') : mended.join(' ')
}

/**
 * Whether every word of `query` is in `label`, or a slip or the start of a word in it:
 * how the Snooze dialog lists its rows ("calender" finds "calendar").
 */
export function looselyIncludes(label: string, query: string): boolean {
  const words = label.toLowerCase().split(/[^a-z\d:]+/)
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((q) =>
      words.some(
        (w) => w.includes(q) || (LETTERS.test(q) && closest(q, [w], allowed(q.length)) !== null)
      )
    )
}

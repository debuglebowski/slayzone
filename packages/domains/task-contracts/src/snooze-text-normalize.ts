/**
 * Typed snooze text, made plain for the parser (`snooze-text.ts`): lowercase, no
 * diacritics or stray punctuation, typos fixed, abbreviations spelled out, and Swedish
 * said in English ("imorgon kl 14" → "tomorrow at 14", "om en halvtimme" → "in 30
 * minutes", "kvart i tre" → "2:45"). The result is what chrono-node and the parser's own
 * rules read; nothing here decides a time.
 */

/** Month names as the parser's rules match them: full names and their abbreviations. */
export const MONTH_PATTERN =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'

/** Weekday names and their abbreviations. */
export const WEEKDAY_PATTERN =
  'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?'

/** Words that name a day: a day number or a clock time may follow ("fri 9", "today 15"). */
export const DAY_WORD_PATTERN = `today|tomorrow|tonight|${WEEKDAY_PATTERN}`

/** Swedish number words (diacritics stripped) → digits. "en"/"ett" only before a unit. */
const SV_NUMBERS: Record<string, string> = {
  tva: '2',
  tre: '3',
  fyra: '4',
  fem: '5',
  sex: '6',
  sju: '7',
  atta: '8',
  nio: '9',
  tio: '10',
  elva: '11',
  tolv: '12',
  femton: '15',
  tjugo: '20',
  trettio: '30',
  fyrtio: '40',
  fyrtiofem: '45',
  femtio: '50',
  nittio: '90'
}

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
  // Swedish durations.
  [/\b(?:en|1) och en halv (?:timme|timmar)\b/g, '90 minutes'],
  [/\b(\d+) och en halv (?:timme|timmar)\b/g, (_, n) => `${n}.5 hours`],
  [/\b(?:en )?halv ?timme\b/g, '30 minutes'],
  [/\b3 kvart\b/g, '45 minutes'],
  [/\b(?:ett )?par\b/g, '2'],
  [/\bnagra\b/g, 'a few'],
  // Swedish clock: "halv 3" is half way to three.
  [/\bhalv (\d{1,2})\b/g, (_, h) => `${(Number(h) + 23) % 24}:30`],
  [/\bkvart over (\d{1,2})\b/g, (_, h) => `${h}:15`],
  [/\bkvart i (\d{1,2})\b/g, (_, h) => `${(Number(h) + 23) % 24}:45`],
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
  // Ends of things.
  [/\b(?:close|end) of business\b/g, 'eod'],
  [/\bend of (?:the |this |to)?(?:work ?)?day\b/g, 'eod'],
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

/** Single words (diacritics stripped) → their English, after the phrases. */
const WORDS: Record<string, string> = {
  // English shorthand.
  tmrw: 'tomorrow',
  tmr: 'tomorrow',
  tmw: 'tomorrow',
  tmrow: 'tomorrow',
  tmro: 'tomorrow',
  '2moro': 'tomorrow',
  '2morrow': 'tomorrow',
  '2mrw': 'tomorrow',
  tdy: 'today',
  tonite: 'tonight',
  '2nite': 'tonight',
  nxt: 'next',
  wk: 'week',
  wks: 'weeks',
  hr: 'hour',
  morn: 'morning',
  arvo: 'afternoon',
  midday: 'noon',
  lunchtime: 'lunch',
  xmas: 'christmas',
  nye: 'new years eve',
  tues: 'tuesday',
  weds: 'wednesday',
  thur: 'thursday',
  // Swedish.
  om: 'in',
  kl: 'at',
  klockan: 'at',
  vid: 'at',
  pa: 'on',
  den: 'the',
  i: 'in',
  idag: 'today',
  imorgon: 'tomorrow',
  imorron: 'tomorrow',
  imorrn: 'tomorrow',
  igar: 'yesterday',
  ikvall: 'tonight',
  overmorgon: 'in 2 days',
  bitti: 'morning',
  morgon: 'morning',
  morgonen: 'morning',
  formiddag: 'morning',
  formiddagen: 'morning',
  fm: 'am',
  em: 'pm',
  eftermiddag: 'afternoon',
  eftermiddagen: 'afternoon',
  kvall: 'evening',
  kvallen: 'evening',
  natt: 'night',
  natten: 'night',
  lunchen: 'lunch',
  lunchtid: 'lunch',
  efter: 'after',
  fore: 'before',
  innan: 'before',
  nasta: 'next',
  kommande: 'next',
  denna: 'this',
  detta: 'this',
  helg: 'weekend',
  helgen: 'weekend',
  mandag: 'monday',
  mandagen: 'monday',
  man: 'monday',
  tisdag: 'tuesday',
  tisdagen: 'tuesday',
  tis: 'tuesday',
  onsdag: 'wednesday',
  onsdagen: 'wednesday',
  ons: 'wednesday',
  torsdag: 'thursday',
  torsdagen: 'thursday',
  tor: 'thursday',
  tors: 'thursday',
  fredag: 'friday',
  fredagen: 'friday',
  fre: 'friday',
  lordag: 'saturday',
  lordagen: 'saturday',
  lor: 'saturday',
  sondag: 'sunday',
  sondagen: 'sunday',
  son: 'sunday',
  januari: 'january',
  februari: 'february',
  mars: 'march',
  maj: 'may',
  juni: 'june',
  juli: 'july',
  augusti: 'august',
  oktober: 'october',
  okt: 'oct',
  minut: 'minute',
  minuter: 'minutes',
  minuten: 'minute',
  timme: 'hour',
  timmar: 'hours',
  timmen: 'hour',
  tim: 'hours',
  dag: 'day',
  dagen: 'day',
  dagar: 'days',
  vecka: 'week',
  veckor: 'weeks',
  veckan: 'week',
  manad: 'month',
  manader: 'months',
  manaden: 'month',
  jul: 'christmas eve',
  julen: 'christmas eve',
  julafton: 'christmas eve',
  juldagen: 'christmas day',
  nyarsafton: 'new years eve',
  nyar: 'new year',
  nyaret: 'new year',
  nyarsdagen: 'new year',
  pask: 'easter',
  pasken: 'easter',
  paskdagen: 'easter',
  midsommar: 'midsummer',
  midsommarafton: 'midsummer',
  jobbet: 'work',
  arbetet: 'work'
}

/** The English words the parser knows, beyond `WORDS`' own: what a typo is checked against. */
const ENGLISH = `today tomorrow tonight yesterday morning afternoon evening night noon midnight
  lunch next this last week weeks month months year years hour hours minute minutes mins
  day days monday tuesday wednesday thursday friday saturday sunday january february march
  april may june july august september october november december christmas easter
  midsummer weekend after before work end start beginning early middle half quarter couple
  few and the at on in of eve boxing new eod eow eom eoy thurs sept close business until
  till remind snooze`

/** Swedish words only phrases use ("halv tre", "i slutet av"): known, never typos. */
const SWEDISH = `halv halvtimme kvart over och i slutet borjan mitten av pa dagens veckans
  manadens annandag annandagen morse par ett en nagra`

/** Every known word: typos are fixed toward these, never away from them. */
const VOCABULARY = new Set([
  ...ENGLISH.split(/\s+/).filter(Boolean),
  ...SWEDISH.split(/\s+/).filter(Boolean),
  ...Object.keys(WORDS),
  ...Object.keys(SV_NUMBERS)
])
/** The words a typo may become: short ones are too easy to land on by accident. */
const TYPO_TARGETS = [...VOCABULARY].filter((w) => w.length >= 4 && /^[a-z]+$/.test(w))

/** Edits between `a` and `b` (insert, delete, substitute, swap two neighbours), capped. */
function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

/**
 * The known word `word` is a typo of ("tomorow" → "tomorrow"), or `word` itself: one
 * edit allowed in words up to 6 letters, two from 7. Only a single closest word counts —
 * a tie between two is a guess.
 */
function fixTypo(word: string): string {
  // Four letters is too short to guess from: "soon" is one edit from "noon".
  if (word.length < 5 || VOCABULARY.has(word) || !/^[a-z]+$/.test(word)) return word
  const cap = word.length >= 7 ? 2 : 1
  let best: string[] = []
  let bestDistance = cap + 1
  for (const target of TYPO_TARGETS) {
    const distance = editDistance(word, target, cap)
    if (distance < bestDistance) {
      bestDistance = distance
      best = [target]
    } else if (distance === bestDistance) best.push(target)
  }
  if (bestDistance > cap) return word
  // Two spellings of one word ("imorgon", "tomorrow") are no tie.
  const meanings = new Set(best.map((w) => WORDS[w] ?? w))
  return meanings.size === 1 ? best[0] : word
}

const replaceAll = (text: string, phrases: Phrase[]): string =>
  phrases.reduce(
    (s, [pattern, replacement]) =>
      s.replace(pattern, replacement as (substring: string, ...args: string[]) => string),
    text
  )

const mapWords = (text: string, map: (word: string) => string): string =>
  text.replace(/[a-z0-9]+/g, (word) => map(word))

/** `text` as the parser reads it; '' when nothing is left. */
export function normalizeSnoozeText(text: string): string {
  let s = text.normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()
  s = s
    .replace(/\b([ap])\.m\.?/g, '$1m')
    .replace(/['’‘`]/g, '')
    .replace(/\bx-mas\b/g, 'xmas')
    .replace(/([a-z])-(?=[a-z\d])/g, '$1 ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\b(\d{1,2}):[ea]\b/g, '$1th')
    .replace(/\bkl\./g, 'kl')
    .replace(/@/g, ' at ')
    .replace(/[!?;,"()~]/g, ' ')
    // "kl9" → "kl 9", "3p" → "3pm", "20 mn" → "20 min", "3ish" → "3".
    .replace(/\bkl(?=\d)/g, 'kl ')
    .replace(/(\d)([ap])\b/g, '$1$2m')
    .replace(/(\d)\s*mn\b/g, '$1 min')
    .replace(/(\d)\s*ish\b/g, '$1')
    // Roughly a time is that time: "around 3", "ca 3", "runt 3", "ungefär 3".
    .replace(/\b(?:around|about|approx(?:imately)?|circa|ca|runt|ungefar|omkring)\b/g, ' ')
    .replace(/\.(?=\s|$)/g, ' ')
  s = mapWords(s, fixTypo)
  s = mapWords(s, (w) => SV_NUMBERS[w] ?? w)
  s = replaceAll(s, SV_PHRASES)
  s = mapWords(s, (w) => WORDS[w] ?? w)
  s = replaceAll(s, EN_PHRASES)
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * The words a typed snooze is made of, English and Swedish (diacritics stripped), and the
 * kinds of word they are: `snooze-text-typos.ts` mends spelling toward them,
 * `snooze-text-normalize.ts` puts them all in one English.
 */

/** Month names as the parser's rules match them: full names and their abbreviations. */
export const MONTH_PATTERN =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'

/** Weekday names and their abbreviations. */
export const WEEKDAY_PATTERN =
  'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?'

/** Words that name a day: a day number or a clock time may follow ("fri 9", "today 15"). */
export const DAY_WORD_PATTERN = `today|tomorrow|tonight|${WEEKDAY_PATTERN}`

/** Number words → digits. Swedish "en"/"ett" count only before a unit (a phrase). */
const EN_ONES = 'one two three four five six seven eight nine'.split(' ')
const EN_TEENS =
  'ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
export const EN_TENS = 'twenty thirty forty fifty sixty ninety'.split(' ')
const SV_TWO_TO_NINE = 'tva tre fyra fem sex sju atta nio'.split(' ')
const SV_TEENS = 'tio elva tolv tretton fjorton femton sexton sjutton arton nitton'.split(' ')
const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  ninety: 90,
  tjugo: 20,
  trettio: 30,
  fyrtio: 40,
  femtio: 50,
  sextio: 60,
  nittio: 90
}
export const NUMBERS: Record<string, string> = Object.fromEntries(
  [
    ...EN_ONES.map((w, i) => [w, i + 1] as const),
    ...EN_TEENS.map((w, i) => [w, i + 10] as const),
    ...SV_TWO_TO_NINE.map((w, i) => [w, i + 2] as const),
    ...SV_TEENS.map((w, i) => [w, i + 10] as const),
    ...Object.entries(TENS),
    // One word in Swedish: "tjugofem", "fyrtiofem".
    ...Object.entries(TENS)
      .filter(([w]) => !EN_TENS.includes(w))
      .flatMap(([w, tens]) => SV_TWO_TO_NINE.map((o, i) => [w + o, tens + i + 2] as const))
  ].map(([w, n]) => [w, String(n)])
)

/** Single words (diacritics stripped) → their English, after the Swedish phrases. */
export const WORDS: Record<string, string> = {
  // English shorthand.
  tmrw: 'tomorrow',
  tmr: 'tomorrow',
  tmw: 'tomorrow',
  tmrow: 'tomorrow',
  tmro: 'tomorrow',
  tomoz: 'tomorrow',
  '2moro': 'tomorrow',
  '2morrow': 'tomorrow',
  '2mrw': 'tomorrow',
  tdy: 'today',
  tonite: 'tonight',
  '2nite': 'tonight',
  nite: 'night',
  midnite: 'midnight',
  teh: 'the',
  nxt: 'next',
  snart: 'soon',
  senare: 'later',
  nex: 'next',
  yr: 'year',
  yrs: 'years',
  mnth: 'month',
  mnths: 'months',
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
  thr: 'thursday',
  // Swedish.
  om: 'in',
  inom: 'in',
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
  imorn: 'tomorrow',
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
  nast: 'next',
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
  timma: 'hour',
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
  mnd: 'month',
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

const list = (text: string): string[] => text.split(/\s+/).filter(Boolean)

/** Lengths of time: what follows a number ("2 dasy"), "a" or "next". */
export const UNITS = list(`minute minutes min mins hour hours hr hrs day days week weeks wk wks
  month months year years yr yrs
  minut minuter timme timma timmar tim dag dagar vecka veckor manad manader`)

/** Days, months and parts of a day: the words a time is named by. */
export const TIME_NAMES = [
  ...list(`today tomorrow tonight yesterday morning afternoon evening night noon midnight midday
    lunch weekend monday tuesday wednesday thursday friday saturday sunday january february
    march april may june july august september october november december christmas easter
    midsummer eod eom eow eoy`),
  ...list(`imorgon imorron imorrn imorn morron morrn igar ikvall overmorgon morgon formiddag
    eftermiddag kvall natt helg helgen mandag tisdag onsdag torsdag fredag lordag sondag
    januari februari mars maj juni juli augusti oktober julafton juldagen nyarsafton nyar
    nyarsdagen pask paskdagen midsommar midsommarafton lunchen`)
]

/** Three-letter names two swapped letters still show ("fir", "dce"). */
export const SHORT_NAMES = list(`mon tue wed thu fri sat sun jan feb mar apr jun jul aug sep oct
  nov dec okt eod eom eow eoy`)

/** Words that say how a time and a day fit together. */
const JOINING = list(`next this last after before start end beginning early late later middle mid
  half quarter couple few and the at on in of eve boxing new sept close business until till
  soon asap remind snooze work around about approximately`)
const JOINING_SV = list(`halv halvtimme halvar kvart over och i slutet borjan mitten av pa dagens
  veckans manadens annandag annandagen morse par ett en nagra runt ungefar omkring`)

/**
 * Ordinary words close to a known one, or that chrono reads itself: left as they are, so
 * "house" never turns into "hour" nor "soon" into "noon".
 */
const LEAVE = list(`an for from now to by ago past like some time never maybe sec secs
  second seconds house yes form free note match marks right throw`)

/** Every known word: typos are mended toward these, never away from them. */
export const VOCABULARY: ReadonlySet<string> = new Set([
  ...UNITS,
  ...TIME_NAMES,
  ...SHORT_NAMES,
  ...JOINING,
  ...JOINING_SV,
  ...Object.keys(WORDS),
  ...Object.keys(NUMBERS)
])

/** Known, or an ordinary word to leave alone. */
export const isKnownWord = (word: string): boolean => VOCABULARY.has(word) || LEAVE.includes(word)

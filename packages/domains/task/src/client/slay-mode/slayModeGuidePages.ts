/**
 * How Slay Mode works (the guide behind Slay Mode's ? button): its pages and the little
 * logic they run. The loop is the guide's map: the intro plays it big, then each of its
 * four steps is a page with Slay Mode's screen, shrunk, showing just that step.
 */

/**
 * Text with keys in it: a string is text, `{ key }` shows as a key, `{ shortcut }` as
 * that shortcut's key as the user bound it.
 */
export type GuideText = readonly (string | { key: string } | { shortcut: string })[]

export type GuideIcon = 'inbox' | 'eye' | 'reply' | 'sword'

export interface GuideLoopStep {
  title: string
  /** The intro's caption under the title. */
  caption: string
  icon: GuideIcon
  /** The keys of the step, shown in the rail. */
  keys: string
}

export const GUIDE_LOOP: readonly GuideLoopStep[] = [
  {
    title: 'A task waits on you',
    caption: 'Its agent asked you something, or stopped.',
    icon: 'inbox',
    keys: ''
  },
  {
    title: 'You see it whole',
    caption: 'Its page opens right here, just as it is.',
    icon: 'eye',
    keys: ''
  },
  {
    title: 'You answer it',
    caption: 'Write a reply — or one key, when that is enough.',
    icon: 'reply',
    keys: '⏎ · A H'
  },
  {
    title: 'It is slain',
    caption: 'Slay Mode brings the next one. Until none wait.',
    icon: 'sword',
    keys: ''
  }
]

export type GuidePageId = 'intro' | 'queue' | 'see' | 'answer' | 'slain' | 'ready'

export interface GuidePage {
  id: GuidePageId
  /** The loop step the page shows; null for the intro and the recap. */
  loop: number | null
  title: string
  text: GuideText
}

const k = (key: string): { key: string } => ({ key })

export const GUIDE_PAGES: readonly GuidePage[] = [
  { id: 'intro', loop: null, title: 'How Slay Mode works', text: [] },
  {
    id: 'queue',
    loop: 0,
    title: 'Tasks that need you line up',
    text: [
      'When an agent asks you something or stops, its task joins the queue. The one waiting longest is first in line.'
    ]
  },
  {
    id: 'see',
    loop: 1,
    title: 'The whole task, inside Slay Mode',
    text: [
      'When its turn comes, the task opens right here, just as it is: its whole chat, and its panels.'
    ]
  },
  {
    id: 'answer',
    loop: 2,
    title: 'Write your answer',
    text: [
      k('⏎'),
      ' puts your keys in the task: write to its agent, ',
      k('⏎'),
      ' sends, ',
      { shortcut: 'unfocus' },
      ' comes back. Enough with one key? ',
      k('A'),
      ' back to Todo, ',
      k('H'),
      ' snoozes, ',
      k('B'),
      ' blocked on what (back once it clears), ',
      k('D'),
      ' done. ',
      k('Z'),
      ' undoes the last one.'
    ]
  },
  {
    id: 'slain',
    loop: 3,
    title: 'Slain — on to the next',
    text: [
      'Answered, it leaves the queue and the next one takes its place: at once, after 3 seconds, or when you say (⋯ › Move on after you reply).'
    ]
  },
  {
    id: 'ready',
    loop: null,
    title: 'Round and round',
    text: [
      'That’s the whole loop, until no task waits. ',
      k('?'),
      ' shows every shortcut, any time; ',
      k('Esc'),
      ' leaves Slay Mode.'
    ]
  }
]

/** The page showing loop step `n`. */
export function pageOfLoop(n: number): number {
  return GUIDE_PAGES.findIndex((p) => p.loop === n)
}

/** The page `delta` away; null past the last (the guide closes). Never before the first. */
export function guideTarget(index: number, delta: number): number | null {
  const next = index + delta
  if (next > GUIDE_PAGES.length - 1) return null
  return Math.max(0, next)
}

/**
 * Where the loop's token goes: `target` is a point on the loop (0–1), `at` the token's
 * position counted in laps. Going forward it only moves forward (round again past the
 * end), going back only back, so it walks the ring instead of spinning back over it.
 */
export function walkLoop(at: number, target: number, dir: number): number {
  let to = Math.floor(at) + target
  if (dir >= 0 && to < at - 1e-6) to += 1
  if (dir < 0 && to > at + 1e-6) to -= 1
  return to
}

/**
 * The ages in a queue of `n` tasks that came in one after another, `gaps[i]` minutes
 * between task i and the next: the newest is "now", each before it older by the gaps.
 */
export function queueAges(n: number, gaps: readonly number[]): string[] {
  return Array.from({ length: n }, (_, i) => {
    let minutes = 0
    for (let j = i; j < n - 1; j++) minutes += gaps[j] ?? 1
    return minutes ? `${minutes}m` : 'now'
  })
}

export type GuideReply =
  | { kind: 'text'; text: string }
  | { kind: 'back-to-todo' }
  | { kind: 'snooze' }

/** The answer page: writing (the keys are the task's) and what you answered. */
export interface GuideAnswer {
  writing: boolean
  reply: GuideReply | null
}

export type GuideAnswerEvent =
  | { type: 'write' }
  | { type: 'send'; text: string }
  | { type: 'back' }
  | { type: 'back-to-todo' }
  | { type: 'snooze' }

export function guideAnswer(state: GuideAnswer, event: GuideAnswerEvent): GuideAnswer {
  switch (event.type) {
    case 'write':
      return { ...state, writing: true }
    case 'back':
      return { ...state, writing: false }
    case 'send': {
      const text = event.text.trim()
      return text ? { writing: false, reply: { kind: 'text', text } } : state
    }
    case 'back-to-todo':
    case 'snooze':
      return { writing: false, reply: { kind: event.type } }
  }
}

/** What the answer page plays until you take over. */
export const GUIDE_DEMO_REPLY = 'Drop seats_legacy now — keep plan_code until billing moves off it'

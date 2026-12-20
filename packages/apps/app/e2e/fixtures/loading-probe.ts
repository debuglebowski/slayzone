/**
 * What the user sees of an agent's loading, frame by frame: every painted frame
 * (requestAnimationFrame) the probe notes which loading surfaces and which content
 * are on screen, and keeps each change. A flip — a loader over what was already
 * shown, or one loader handing over to a different one — is in the record even when
 * it lasts a single frame, which no `expect(...).toBeVisible()` poll can see.
 *
 * Surfaces (kinds):
 *   chat-admission   the chat's restoration slot ("Loading chat…" spinner)
 *   chat-waiting     waiting on its computer ("Waiting for computer…")
 *   chat-wait-card   the computer's progress card ("Getting this chat ready")
 *   chat-hydrating   the chat's history load (the dot grid, aria-label "Loading chat")
 *   task-folder      the task's folder still loading (dot grid, aria-label "Loading the task folder")
 *   pulse            any other dot grid (a terminal's boot / replay overlay)
 *   chat-rows        the chat timeline's rows
 *   chat-empty       the empty chat's welcome
 *   xterm            a terminal
 */
import type { Page } from '@playwright/test'

export interface LoadingFrame {
  /** ms since the probe started. */
  t: number
  /** The kinds on screen, sorted, comma-joined ('' = none). */
  sig: string
}

export const LOADER_KINDS = [
  'chat-admission',
  'chat-waiting',
  'chat-wait-card',
  'chat-hydrating',
  'task-folder',
  'pulse'
] as const
export const CONTENT_KINDS = ['chat-rows', 'chat-empty', 'xterm'] as const

type ProbeWindow = Window & {
  __loadingProbe?: { frames: LoadingFrame[]; stop: () => void }
}

/** Starts recording; `root` limits it to what is under that selector (default: the window). */
export async function startLoadingProbe(page: Page, root?: string): Promise<void> {
  await page.evaluate((root) => {
    const w = window as ProbeWindow
    w.__loadingProbe?.stop()
    const visible = (el: Element): boolean => {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
      const r = el.getBoundingClientRect()
      return (
        r.width > 0 &&
        r.height > 0 &&
        r.bottom > 0 &&
        r.right > 0 &&
        r.top < window.innerHeight &&
        r.left < window.innerWidth
      )
    }
    const kinds = (): string => {
      const out = new Set<string>()
      const scopes: ParentNode[] = root ? [...document.querySelectorAll(root)] : [document]
      for (const scope of scopes) {
        for (const el of scope.querySelectorAll('[role="status"]')) {
          if (!visible(el)) continue
          const label = el.getAttribute('aria-label')
          const text = (el.textContent ?? '').trim()
          if (label === 'Loading chat') out.add('chat-hydrating')
          else if (label === 'Loading the task folder') out.add('task-folder')
          else if (text.startsWith('Loading chat')) out.add('chat-admission')
          else if (text.startsWith('Waiting for computer')) out.add('chat-waiting')
          else if (text.includes('Getting this chat ready')) out.add('chat-wait-card')
        }
        for (const el of scope.querySelectorAll('.pulse-grid-field'))
          if (
            visible(el) &&
            !el.closest('[aria-label="Loading chat"], [aria-label="Loading the task folder"]')
          )
            out.add('pulse')
        for (const el of scope.querySelectorAll('[data-chat-scroll-content]'))
          if (visible(el) && el.querySelector('[data-index], [data-chat-text], [data-row]'))
            out.add('chat-rows')
        for (const el of scope.querySelectorAll('[data-testid="chat-empty-provider-logo"]'))
          if (visible(el)) out.add('chat-empty')
        for (const el of scope.querySelectorAll('.xterm')) if (visible(el)) out.add('xterm')
      }
      return [...out].sort().join(',')
    }
    const start = performance.now()
    const frames: LoadingFrame[] = []
    let last: string | null = null
    let raf = 0
    const tick = (): void => {
      const sig = kinds()
      if (sig !== last) {
        frames.push({ t: Math.round(performance.now() - start), sig })
        last = sig
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    w.__loadingProbe = { frames, stop: () => cancelAnimationFrame(raf) }
  }, root ?? null)
}

/** Stops recording; what changed, in order. */
export async function stopLoadingProbe(page: Page): Promise<LoadingFrame[]> {
  return page.evaluate(() => {
    const w = window as ProbeWindow
    const probe = w.__loadingProbe
    probe?.stop()
    delete w.__loadingProbe
    return probe?.frames ?? []
  })
}

/** What is still recorded so far, without stopping. */
export async function readLoadingProbe(page: Page): Promise<LoadingFrame[]> {
  return page.evaluate(() => [...((window as ProbeWindow).__loadingProbe?.frames ?? [])])
}

const kindsOf = (sig: string): string[] => (sig ? sig.split(',') : [])
const isLoader = (k: string): boolean => (LOADER_KINDS as readonly string[]).includes(k)
const isContent = (k: string): boolean => (CONTENT_KINDS as readonly string[]).includes(k)

/** The loader kinds, in the order they first showed. */
export function loaderSequence(frames: LoadingFrame[]): string[] {
  const seq: string[] = []
  for (const f of frames)
    for (const k of kindsOf(f.sig)) if (isLoader(k) && seq[seq.length - 1] !== k) seq.push(k)
  return seq
}

/**
 * Loaders that showed after the agent's content had shown without one: the flips the
 * user sees as "it loaded, then it went back to loading".
 */
export function loadersAfterContent(frames: LoadingFrame[]): LoadingFrame[] {
  let settled = false
  const out: LoadingFrame[] = []
  for (const f of frames) {
    const kinds = kindsOf(f.sig)
    const loading = kinds.some(isLoader)
    if (!loading && kinds.some(isContent)) settled = true
    else if (settled && loading) out.push(f)
  }
  return out
}

/** Any frame with a loader at all. */
export function anyLoader(frames: LoadingFrame[]): LoadingFrame[] {
  return frames.filter((f) => kindsOf(f.sig).some(isLoader))
}

/** One line per change, for a failure message. */
export function describeFrames(frames: LoadingFrame[]): string {
  return frames.map((f) => `${String(f.t).padStart(6)}ms  ${f.sig || '(nothing)'}`).join('\n')
}

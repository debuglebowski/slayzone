import type { Page } from '@playwright/test'

/**
 * What each Escape met: "the dialog stayed open" says nothing about who had the key. The
 * window keeps its last few, with the surfaces open at that moment and whether one took
 * it; a failing test writes them next to its logs (`_failureLogs`).
 */
type EscapeWindow = Window & { __e2eEscapes?: string[] }

const KEPT = 20

/** Start keeping them in this document (once; a reload starts over). */
export async function recordEscapes(page: Page): Promise<void> {
  const started = page.evaluate((kept) => {
    const w = window as EscapeWindow
    if (w.__e2eEscapes) return
    const log: string[] = (w.__e2eEscapes = [])
    const surfaces = (): string =>
      [
        ...document.querySelectorAll(
          '[data-radix-popper-content-wrapper] > *, [role="dialog"], [role="alertdialog"]'
        )
      ]
        .map((el) => {
          const name = el.getAttribute('data-testid') ?? el.getAttribute('data-slot') ?? el.tagName
          const text = el.textContent?.slice(0, 40)
          return `${name}[${el.getAttribute('data-state')}${el.checkVisibility() ? '' : ', hidden'}] "${text}"`
        })
        .join(' | ')
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return
        const at = Math.round(performance.now())
        const focused = document.activeElement
        const before = surfaces()
        setTimeout(() => {
          log.push(
            `+${at}ms focus=${focused?.getAttribute('data-testid') ?? focused?.tagName} taken=${e.defaultPrevented}\n  before: ${before}\n  after:  ${surfaces()}`
          )
          log.splice(0, log.length - kept)
        }, 100)
      },
      { capture: true }
    )
  }, KEPT)
  await soon(started, undefined)
}

export function readEscapes(page: Page): Promise<string[]> {
  return soon(
    page.evaluate(() => (window as EscapeWindow).__e2eEscapes ?? []),
    []
  )
}

/** Best effort: a window that is reloading or stuck must not hold up the test. */
function soon<T>(answer: Promise<T>, otherwise: T): Promise<T> {
  return Promise.race([
    answer.catch(() => otherwise),
    new Promise<T>((resolve) => setTimeout(resolve, 2_000, otherwise))
  ])
}

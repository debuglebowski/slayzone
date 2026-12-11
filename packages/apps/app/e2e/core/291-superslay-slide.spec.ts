/**
 * SuperSlay slides between tasks: the old page goes out the way the queue runs (J: up,
 * K: down) as the new one comes in, fast, with the new page shown at once. Nothing
 * slides under reduced motion.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

interface Sample {
  t: number
  shown: string | null
  leaving: string | null
  /** The leaving page's offsets, px. */
  leavingX: number
  leavingY: number
}

const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')

/** Presses `key` while sampling the task panel every frame for `ms`. */
async function sampleMove(page: Page, key: string, ms = 600): Promise<Sample[]> {
  await page.getByTestId('superslay-exit').focus()
  const sampling = page.evaluate((duration) => {
    return new Promise<Sample[]>((resolve) => {
      const samples: Sample[] = []
      const start = performance.now()
      const frame = (): void => {
        const leaving = document.querySelector<HTMLElement>('[data-superslay-leaving]')
        samples.push({
          t: performance.now() - start,
          shown:
            document
              .querySelector('[data-testid="superslay-task"]')
              ?.getAttribute('data-task-id') ?? null,
          leaving: leaving?.getAttribute('data-superslay-page') ?? null,
          leavingX: leaving ? new DOMMatrix(getComputedStyle(leaving).transform).m41 : 0,
          leavingY: leaving ? new DOMMatrix(getComputedStyle(leaving).transform).m42 : 0
        })
        if (performance.now() - start < duration) requestAnimationFrame(frame)
        else resolve(samples)
      }
      requestAnimationFrame(frame)
    })
  }, ms)
  await page.keyboard.press(key)
  return sampling
}

/** SuperSlay reopened with the slide setting `slide`. */
async function withSlide(page: Page, slide: string): Promise<void> {
  if (await page.getByTestId('superslay').isVisible()) {
    await page.getByTestId('superslay-exit').focus()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('superslay')).toBeHidden()
  }
  const s = seed(page)
  await s.setSetting('superslay', JSON.stringify({ slide }))
  await s.refreshData()
  await openSuperSlay(page)
}

async function openSuperSlay(page: Page): Promise<void> {
  if (!(await page.getByTestId('superslay').isVisible()))
    await page.keyboard.press('ControlOrMeta+Shift+S')
  await expect(page.getByTestId('superslay')).toBeVisible()
  await expect(page.getByTestId('superslay-waiting-value')).toHaveText('3')
  // The neighbours mount a beat after SuperSlay opens.
  await page.waitForTimeout(1_000)
}

test.describe('SuperSlay: the slide between tasks', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Slide',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Slide A', 'Slide B', 'Slide C']) {
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
    }
  })

  test.afterAll(async ({ mainWindow }) => {
    await mainWindow.emulateMedia({ reducedMotion: 'no-preference' })
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('J slides forward, K back; the new page shows at once', async ({ mainWindow }) => {
    await mainWindow.emulateMedia({ reducedMotion: 'no-preference' })
    await openSuperSlay(mainWindow)

    for (const [key, sign] of [
      ['j', -1],
      ['k', 1]
    ] as const) {
      const before = await shownTaskId(mainWindow)
      const samples = await sampleMove(mainWindow, key)
      const moved = samples.findIndex((s) => s.shown !== before)
      expect(moved).toBeGreaterThanOrEqual(0)
      // The old page goes out as the new one shows: in the same frame.
      expect(samples[moved].leaving).toBe(before)
      const going = samples.filter((s) => s.leaving === before)
      // It moves the queue's way (J: out the top, K: out the bottom).
      expect(going.some((s) => Math.sign(s.leavingY) === sign && Math.abs(s.leavingY) > 20)).toBe(
        true
      )
      // Fast: gone well within the sampled window.
      const last = going.at(-1)!
      expect(last.t - samples[moved].t).toBeLessThan(400)
      expect(samples.at(-1)!.leaving).toBeNull()
      await expect(mainWindow.getByTestId('superslay-task')).toHaveCount(1)
    }
  })

  test('the setting: sideways slides along X; Off slides nothing', async ({ mainWindow }) => {
    await mainWindow.emulateMedia({ reducedMotion: 'no-preference' })
    for (const [slide, axis] of [
      ['horizontal', 'x'],
      ['off', null]
    ] as const) {
      await withSlide(mainWindow, slide)
      const before = await shownTaskId(mainWindow)
      const samples = await sampleMove(mainWindow, 'j')
      expect(samples.some((s) => s.shown !== before)).toBe(true)
      const going = samples.filter((s) => s.leaving === before)
      if (!axis) {
        expect(going).toHaveLength(0)
        continue
      }
      expect(going.some((s) => s.leavingX < -20)).toBe(true)
      expect(going.every((s) => s.leavingY === 0)).toBe(true)
    }
    await withSlide(mainWindow, 'vertical')
  })

  test('reduced motion: nothing slides', async ({ mainWindow }) => {
    await mainWindow.emulateMedia({ reducedMotion: 'reduce' })
    await openSuperSlay(mainWindow)
    const before = await shownTaskId(mainWindow)
    // The tests above moved on to the last in line: back from there.
    const samples = await sampleMove(mainWindow, 'k', 300)
    expect(samples.some((s) => s.shown !== before)).toBe(true)
    expect(samples.every((s) => s.leaving === null)).toBe(true)
  })
})

/**
 * SuperSlay's spotlight (S) survives an app restart: turned on, it stays on — the launch
 * that reopens SuperSlay shows it in the spotlight, and so does every opening after —
 * until the user turns it off. It is kept in SuperSlay's per-user setting (`superslay`).
 *
 * The setting is one value that every change rewrites whole; a change made before it had
 * loaded (SuperSlay reopening on launch) was merged into the defaults and saved them over
 * it, the spotlight off. A change now waits for the stored value, and SuperSlay shows only
 * once it has loaded.
 *
 * Isolated instances on one hub port: the spec quits the app, which the shared worker
 * app must survive.
 */
import { mkdirSync, realpathSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  enableSuperSlayLab,
  launchIsolatedElectron,
  waitForUsableComputer
} from '../fixtures/electron'

const superslay = (page: Page) => page.getByTestId('superslay')
const spotlightButton = (page: Page) => page.getByTestId('superslay-spotlight')

/** A key on SuperSlay's own control. */
async function press(page: Page, key: string): Promise<void> {
  if ((await superslay(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(superslay(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
}

async function expectSpotlight(page: Page, on: boolean): Promise<void> {
  if (on) await expect(superslay(page)).toHaveAttribute('data-spotlight', '')
  else await expect(superslay(page)).not.toHaveAttribute('data-spotlight', '')
  await expect(spotlightButton(page)).toHaveAttribute('aria-pressed', String(on))
}

const stored = (page: Page, key: string) =>
  page.evaluate(
    async (k) => (await window.getTrpcVanillaClient().settings.get.query({ key: k })) as string,
    key
  )

async function openSuperSlay(page: Page): Promise<void> {
  await page.locator('#root').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('ControlOrMeta+Shift+S')
  await expect(superslay(page)).toBeVisible({ timeout: 15_000 })
}

/** A free loopback port, so both launches are the same hub (as the fixed port is). */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}

test('the spotlight stays on across an app restart until turned off', async () => {
  test.setTimeout(240_000)
  const hubPort = String(await freePort())
  const extraEnv = () => ({ SLAYZONE_E2E_HUB_PORT: hubPort })
  let repo = ''
  const first = await launchIsolatedElectron({
    name: 'superslay-spotlight-restart',
    extraEnv,
    seedUserData: (dir) => {
      repo = path.join(dir, 'projects', 'spotlight')
      mkdirSync(repo, { recursive: true })
    }
  })
  try {
    const page = first.page
    expect(await waitForUsableComputer(page)).toBe(true)
    await enableSuperSlayLab(page)
    const s = seed(page)
    const p = await s.createProject({
      name: 'Spotlight restart',
      color: '#f59e0b',
      path: realpathSync(repo)
    })
    const t = await s.createTask({
      projectId: p.id,
      title: 'Spotlit across launches',
      status: 'in_progress',
      agentId: 'terminal'
    })
    await s.updateTask({ id: t.id, acknowledged: false })
    await s.refreshData()

    await openSuperSlay(page)
    await expect(page.getByTestId('superslay-task')).toBeVisible({ timeout: 15_000 })
    await expectSpotlight(page, false)
    await press(page, 's')
    await expectSpotlight(page, true)
    // Saved before the quit: the spotlight, and SuperSlay open (the launch reopens it).
    await expect.poll(async () => JSON.parse(await stored(page, 'superslay')).spotlight).toBe(true)
    await expect
      .poll(async () => JSON.parse((await stored(page, 'viewState')) ?? '{}').superSlayOpen)
      .toBe(true)
  } finally {
    await first.close()
  }

  const second = await launchIsolatedElectron({
    name: 'superslay-spotlight-restart',
    extraEnv,
    userDataDir: first.userDataDir
  })
  try {
    const page = second.page
    expect(await waitForUsableComputer(page)).toBe(true)
    // The launch reopens SuperSlay, in the spotlight.
    await expect(superslay(page)).toBeVisible({ timeout: 30_000 })
    await expectSpotlight(page, true)
    // From its first frame: never shown on the defaults (spotlight off) while the stored
    // setting loads. A reload reopens it the way a launch does, watched from the start.
    await page.addInitScript(() => {
      const seen: boolean[] = []
      ;(window as unknown as { __superSlaySeen: boolean[] }).__superSlaySeen = seen
      new MutationObserver(() => {
        const el = document.querySelector('[data-testid="superslay"]')
        if (el && seen.at(-1) !== el.hasAttribute('data-spotlight'))
          seen.push(el.hasAttribute('data-spotlight'))
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-spotlight']
      })
    })
    await page.reload()
    await expect(superslay(page)).toBeVisible({ timeout: 30_000 })
    await expectSpotlight(page, true)
    expect(
      await page.evaluate(
        () => (window as unknown as { __superSlaySeen: boolean[] }).__superSlaySeen
      )
    ).toEqual([true])
    // Left and entered again: still on, and the stored setting with it.
    await press(page, 'Escape')
    await expect(superslay(page)).toBeHidden()
    await openSuperSlay(page)
    await expectSpotlight(page, true)
    expect(JSON.parse(await stored(page, 'superslay')).spotlight).toBe(true)

    // Off only when the user turns it off.
    await press(page, 's')
    await expectSpotlight(page, false)
    await expect.poll(async () => JSON.parse(await stored(page, 'superslay')).spotlight).toBe(false)
  } finally {
    await second.close()
  }
})

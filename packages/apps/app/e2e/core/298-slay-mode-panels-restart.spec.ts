/**
 * Slay Mode's panels keep their state: which are shown, their order and their dragged
 * widths survive moving between tasks, the spotlight going on and off, leaving and
 * entering Slay Mode again, and an app restart. They are kept in Slay Mode's per-user
 * setting (`slay-mode`, its `layout`).
 *
 * Isolated instances on one hub port: the spec quits the app, which the shared worker
 * app must survive.
 */
import { mkdirSync, realpathSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  enableSlayModeLab,
  launchIsolatedElectron,
  waitForUsableComputer
} from '../fixtures/electron'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const panel = (page: Page, p: string) => page.locator(`[data-panel-id="slay-mode:${p}"]`)
const toggle = (page: Page, p: string) => page.getByTestId(`slay-mode-toggle-${p}`)
const box = async (page: Page, p: string) => (await panel(page, p).boundingBox())!
const width = async (page: Page, p: string) => Math.round((await box(page, p)).width)
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')

/** A key on Slay Mode's own control. */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

const stored = (page: Page, key: string) =>
  page.evaluate(
    async (k) => (await window.getTrpcVanillaClient().settings.get.query({ key: k })) as string,
    key
  )

async function openSlayMode(page: Page): Promise<void> {
  await page.locator('#root').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('ControlOrMeta+Shift+S')
  await expect(slayMode(page)).toBeVisible({ timeout: 15_000 })
}

async function drag(page: Page, from: Locator, toX: number, toY: number, nudge = true) {
  const b = (await from.boundingBox())!
  const x = b.x + b.width / 2
  const y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 12, y + 4, { steps: 4 })
  await page.mouse.move(toX, toY, { steps: 12 })
  // One more nudge so a drop's last hit-test runs at the final point.
  if (nudge) await page.mouse.move(toX + 1, toY, { steps: 2 })
  await page.mouse.up()
}

/** The resize handle on screen between `left`'s right edge and `right`'s left. */
async function handleBetween(page: Page, left: string, right: string): Promise<Locator> {
  const l = await box(page, left)
  const r = await box(page, right)
  const handles = await slayMode(page)
    .getByTestId('panel-resize-handle')
    .filter({ visible: true })
    .all()
  for (const h of handles) {
    const x = (await h.boundingBox())!.x
    if (x >= l.x + l.width - 1 && x < r.x) return h
  }
  throw new Error(`no handle between ${left} and ${right}`)
}

async function dragHandle(page: Page, left: string, right: string, dx: number): Promise<void> {
  const h = await handleBetween(page, left, right)
  const b = (await h.boundingBox())!
  await drag(page, h, b.x + b.width / 2 + dx, b.y + b.height / 2, false)
}

/** Left to right, the panels on screen. */
async function order(page: Page): Promise<string[]> {
  const shown: { p: string; x: number }[] = []
  for (const p of ['queue', 'task', 'agent', 'timeline', 'history']) {
    if (!(await panel(page, p).isVisible())) continue
    shown.push({ p, x: (await box(page, p)).x })
  }
  return shown.sort((a, b) => a.x - b.x).map((s) => s.p)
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

test('panels shown, their order and widths survive task switches, the spotlight, leaving and a restart', async () => {
  test.setTimeout(300_000)
  const hubPort = String(await freePort())
  const extraEnv = () => ({ SLAYZONE_E2E_HUB_PORT: hubPort })
  let repo = ''
  // What the panels were left at, checked after the restart.
  let queueWidth = 0
  let agentWidth = 0
  let storedLayout = ''
  const first = await launchIsolatedElectron({
    name: 'slay-mode-panels-restart',
    extraEnv,
    seedUserData: (dir) => {
      repo = path.join(dir, 'projects', 'panels')
      mkdirSync(repo, { recursive: true })
    }
  })
  try {
    const page = first.page
    expect(await waitForUsableComputer(page)).toBe(true)
    await enableSlayModeLab(page)
    const s = seed(page)
    const p = await s.createProject({
      name: 'Panels restart',
      color: '#10b981',
      path: realpathSync(repo)
    })
    const ids: string[] = []
    for (const title of ['Panels A', 'Panels B']) {
      const t = await s.createTask({
        projectId: p.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    await s.refreshData()

    await openSlayMode(page)
    await expect(page.getByTestId('slay-mode-task')).toBeVisible({ timeout: 15_000 })
    expect(await order(page)).toEqual(['queue', 'task', 'agent'])

    // Resized: the Queue 100px wider, the Agent 80px wider.
    const queue0 = await width(page, 'queue')
    const agent0 = await width(page, 'agent')
    await dragHandle(page, 'queue', 'task', 100)
    await expect.poll(() => width(page, 'queue')).toBe(queue0 + 100)
    await dragHandle(page, 'task', 'agent', -80)
    await expect.poll(() => width(page, 'agent')).toBe(agent0 + 80)
    queueWidth = queue0 + 100
    agentWidth = agent0 + 80

    // Moved: the Queue by its header to the Agent's right edge — Task, Agent, Queue.
    const agent = await box(page, 'agent')
    await drag(
      page,
      panel(page, 'queue')
        .locator('[data-panel-header]')
        .first()
        .getByText('Queue', { exact: true }),
      agent.x + agent.width * 0.95,
      agent.y + agent.height * 0.6
    )
    await expect.poll(() => order(page)).toEqual(['task', 'agent', 'queue'])
    await expect.poll(() => width(page, 'queue')).toBe(queueWidth)
    await expect.poll(() => width(page, 'agent')).toBe(agentWidth)

    // Shown and hidden: the Timeline on, the Agent off.
    await toggle(page, 'timeline').click()
    await expect(panel(page, 'timeline')).toBeVisible()
    await toggle(page, 'agent').click()
    await expect(panel(page, 'agent')).toBeHidden()
    await expect.poll(() => order(page)).toEqual(['task', 'queue', 'timeline'])
    const timelineWidth = await width(page, 'timeline')

    // On to the other task: the panels as they were.
    const before = await shownTaskId(page)
    const other = ids.find((id) => id !== before) ?? ''
    await page.getByTestId(`slay-mode-queue-row-${other}`).click()
    await expect.poll(() => shownTaskId(page)).toBe(other)
    await expect.poll(() => order(page)).toEqual(['task', 'queue', 'timeline'])
    await expect.poll(() => width(page, 'queue')).toBe(queueWidth)

    // The spotlight on and off: the panels back as they were.
    await press(page, 's')
    await expect(slayMode(page)).toHaveAttribute('data-spotlight', '')
    await press(page, 's')
    await expect(slayMode(page)).not.toHaveAttribute('data-spotlight', '')
    await expect.poll(() => order(page)).toEqual(['task', 'queue', 'timeline'])
    await expect.poll(() => width(page, 'queue')).toBe(queueWidth)
    await expect.poll(() => width(page, 'timeline')).toBe(timelineWidth)

    // Left and entered again.
    await press(page, 'Escape')
    await expect(slayMode(page)).toBeHidden()
    await openSlayMode(page)
    await expect.poll(() => order(page)).toEqual(['task', 'queue', 'timeline'])
    await expect.poll(() => width(page, 'queue')).toBe(queueWidth)

    // Saved before the quit, Slay Mode open (the launch reopens it).
    await expect
      .poll(async () => JSON.parse((await stored(page, 'viewState')) ?? '{}').slayModeOpen)
      .toBe(true)
    storedLayout = JSON.stringify(JSON.parse(await stored(page, 'slay-mode')).layout)
  } finally {
    await first.close()
  }

  const second = await launchIsolatedElectron({
    name: 'slay-mode-panels-restart',
    extraEnv,
    userDataDir: first.userDataDir
  })
  try {
    const page = second.page
    expect(await waitForUsableComputer(page)).toBe(true)
    // The launch reopens Slay Mode, its panels as they were left.
    await expect(slayMode(page)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('slay-mode-task')).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => order(page)).toEqual(['task', 'queue', 'timeline'])
    await expect(toggle(page, 'agent')).toHaveAttribute('aria-pressed', 'false')
    await expect(toggle(page, 'timeline')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => width(page, 'queue')).toBe(queueWidth)
    expect(JSON.stringify(JSON.parse(await stored(page, 'slay-mode')).layout)).toBe(storedLayout)

    // The Agent shown again (the Timeline off, for the room): back in its place, at its
    // dragged width.
    await toggle(page, 'timeline').click()
    await expect(panel(page, 'timeline')).toBeHidden()
    await toggle(page, 'agent').click()
    await expect(panel(page, 'agent')).toBeVisible()
    await expect.poll(() => order(page)).toEqual(['task', 'agent', 'queue'])
    await expect.poll(() => width(page, 'agent')).toBe(agentWidth)
    await expect.poll(() => width(page, 'queue')).toBe(queueWidth)
  } finally {
    await second.close()
  }
})

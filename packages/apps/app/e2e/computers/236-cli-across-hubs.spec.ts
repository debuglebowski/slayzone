import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { test as base, expect } from '@playwright/test'
import {
  cliRoot,
  cliEnv,
  bootConfigPath,
  launchIsolatedElectron,
  waitForUsableComputer
} from '../fixtures/electron'
import {
  APP_DIR,
  authorizeHubInApp,
  spawnSecondHub,
  waitForHubHealth,
  withHubClient,
  type SecondHub
} from '../fixtures/second-hub'
import { homeTempDir, removeHomeTempDirs } from '../fixtures/home-temp-dirs'

type Launched = Awaited<ReturnType<typeof launchIsolatedElectron>>

/**
 * `slay` on every hub the app is connected to, through the app's own hub: the app
 * holds the sign-in for hub B, so the CLI needs none of its own.
 *
 *   - `projects list` shows both hubs' projects, with the hub each is on;
 *   - `--hub "Hub B"` runs a command on hub B;
 *   - a task id the app's hub does not have is found on hub B and acted on there;
 *   - what runs code on hub B (terminals) is refused.
 */
base.afterAll(removeHomeTempDirs)

base.describe('slay across the app’s hubs', () => {
  base('list, --hub, routing by id, and the refusal', async () => {
    base.setTimeout(240_000)
    const store = fs.mkdtempSync(path.join(APP_DIR, 'e2e-cli-hubs-'))
    let hub: SecondHub | null = null
    let launched: Launched | null = null
    try {
      hub = await spawnSecondHub(store)
      await waitForHubHealth(hub.port)
      const hubUrl = hub.url
      launched = await launchIsolatedElectron({
        name: 'cli-across-hubs',
        seedUserData: (userDataDir) => {
          fs.mkdirSync(path.dirname(bootConfigPath(userDataDir)), { recursive: true })
          fs.writeFileSync(
            bootConfigPath(userDataDir),
            JSON.stringify({
              server_mode: 'local',
              multi_hub: true,
              hubs: [{ id: 'remote-b', kind: 'remote', label: 'Hub B', url: hubUrl }],
              default_hub_id: 'local'
            })
          )
        },
        extraEnv: (userDataDir) => ({ SLAYZONE_ROOT: userDataDir })
      })
      const page = launched.page
      await page.waitForSelector('#root', { timeout: 20_000 })
      expect(await waitForUsableComputer(page), 'local computer up').toBe(true)
      await authorizeHubInApp(page, 'remote-b', hub.token)

      // A project on the app's own hub, and one on hub B (once the app's computer
      // has joined it) with a task in it.
      const localProjectId = await page.evaluate(
        async (folder) =>
          (
            await window
              .getTrpcVanillaClient()
              .projects.create.mutate({ name: 'Here Project', color: '#2563eb', path: folder })
          ).id,
        homeTempDir('cli-hubs-a')
      )
      const folderB = homeTempDir('cli-hubs-b')
      let remoteProjectId = ''
      await expect
        .poll(
          async () => {
            const created = (await withHubClient(hub!, (c) =>
              c.projects.create.mutate({ name: 'SlayZone remote', color: '#16a34a', path: folderB })
            ).catch(() => null)) as { id: string } | null
            remoteProjectId = created?.id ?? ''
            return remoteProjectId !== ''
          },
          { timeout: 90_000, message: 'a project on hub B' }
        )
        .toBe(true)
      const remoteTask = (await withHubClient(hub, (c) =>
        c.task.create.mutate({ projectId: remoteProjectId, title: 'Lives on B', status: 'todo' })
      )) as { id: string }

      const rootDir = await cliRoot(launched.app)
      const sidecarPort = await launched.app.evaluate(
        () => (globalThis as Record<string, unknown>).__serverPort as number
      )
      expect(sidecarPort).toBeGreaterThan(0)
      const run = (args: string[]) =>
        promisify(execFile)('node', [path.resolve(APP_DIR, '../cli/dist/slay.js'), ...args], {
          env: cliEnv(rootDir, sidecarPort),
          timeout: 90_000
        })

      // Every hub's projects, each with its hub.
      const projects = JSON.parse((await run(['projects', 'list', '--json'])).stdout) as Array<{
        id: string
        hub_id: string
        hub_label: string
      }>
      expect(projects.find((p) => p.id === localProjectId)?.hub_id).toBe('local')
      expect(projects.find((p) => p.id === remoteProjectId)?.hub_label).toBe('Hub B')

      // `--hub` by the app's label.
      const listed = JSON.parse(
        (await run(['--hub', 'Hub B', 'tasks', 'list', '--project', remoteProjectId, '--json']))
          .stdout
      ) as Array<{ id: string }>
      expect(listed.map((t) => t.id)).toContain(remoteTask.id)

      // An id the app's hub does not have: found on hub B, updated there.
      const updated = await run(['tasks', 'update', remoteTask.id, '--title', 'Renamed by slay'])
      expect(updated.stderr).toContain('Hub B')
      await expect
        .poll(async () => {
          const tasks = (await withHubClient(hub!, (c) => c.task.getAll.query())) as Array<{
            id: string
            title: string
          }>
          return tasks.find((t) => t.id === remoteTask.id)?.title
        })
        .toBe('Renamed by slay')

      // Terminals stay with the hub that owns them.
      const refused = await run(['--hub', 'Hub B', 'pty', 'list']).then(
        () => '',
        (error: { stderr?: string }) => error.stderr ?? ''
      )
      expect(refused).toContain('not available on another hub')
    } finally {
      if (launched) await launched.close()
      if (hub) await hub.stop()
      fs.rmSync(store, { recursive: true, force: true })
    }
  })
})

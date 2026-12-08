import {
  test,
  expect,
  seed,
  clickProject,
  goHome,
  TEST_PROJECT_PATH,
  resetApp,
  cliRoot,
  cliEnv
} from '../fixtures/electron'
import { spawnSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'
import os from 'os'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SLAY_JS = path.resolve(__dirname, '..', '..', '..', 'cli', 'dist', 'slay.js')

test.describe('CLI: slay', () => {
  let rootDir = ''
  let projectId = ''
  let mcpPort = 0
  const PROJECT_ABBREV = 'CL'

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    if (!fs.existsSync(SLAY_JS)) {
      throw new Error(`CLI not built. Run: pnpm --filter @slayzone/cli build\nExpected: ${SLAY_JS}`)
    }

    // The install ROOT the running app was launched with. `cliEnv` narrows it to
    // the app's channel-scoped hub root, which is where the DB actually lives, so
    // the CLI derives the same slayzone.dev.data.sqlite (tests are never packaged).
    rootDir = await cliRoot(electronApp)

    // Discover dynamic MCP port
    mcpPort = await electronApp.evaluate(async () => {
      for (let i = 0; i < 20; i++) {
        const p = (globalThis as Record<string, unknown>).__serverPort
        if (p) return p as number
        await new Promise((r) => setTimeout(r, 250))
      }
      return 0
    })
    expect(mcpPort).toBeTruthy()

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'CLI Test', color: '#10b981', path: TEST_PROJECT_PATH })
    projectId = p.id

    await s.createTask({ projectId, title: 'CLI seeded todo task', status: 'todo' })
    await s.createTask({ projectId, title: 'CLI seeded done task', status: 'done' })
    await s.createTask({ projectId, title: 'CLI seeded in progress task', status: 'in_progress' })

    await s.refreshData()
    await goHome(mainWindow)
    await clickProject(mainWindow, PROJECT_ABBREV)
  })

  const runCli = (...args: string[]) => {
    const env: Record<string, string> = cliEnv(rootDir)
    // Strip inherited task-context env so CLI tests exercise default-project
    // logic instead of falling back to the parent shell's project/task.
    delete env.SLAYZONE_PROJECT_ID
    delete env.SLAYZONE_TASK_ID
    return spawnSync('node', [SLAY_JS, ...args], { env, encoding: 'utf8' })
  }

  // --- slay tasks list ---

  test.describe('slay tasks list', () => {
    test('lists all tasks', () => {
      const r = runCli('tasks', 'list')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI seeded todo task')
      expect(r.stdout).toContain('CLI seeded done task')
      expect(r.stdout).toContain('CLI seeded in progress task')
    })

    test('--status filters tasks', () => {
      const r = runCli('tasks', 'list', '--status', 'todo')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI seeded todo task')
      expect(r.stdout).not.toContain('CLI seeded in progress task')
    })

    test('--done shows only done tasks', () => {
      const r = runCli('tasks', 'list', '--done')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI seeded done task')
      expect(r.stdout).not.toContain('CLI seeded todo task')
    })

    test('--project filters by project name', () => {
      const r = runCli('tasks', 'list', '--project', 'cli test')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI seeded todo task')
    })

    test('--json outputs valid JSON array', () => {
      const r = runCli('tasks', 'list', '--json')
      expect(r.status).toBe(0)
      const tasks = JSON.parse(r.stdout)
      expect(Array.isArray(tasks)).toBe(true)
      expect(tasks.some((t: { title: string }) => t.title === 'CLI seeded todo task')).toBe(true)
    })

    test('--limit caps results', () => {
      const r = runCli('tasks', 'list', '--json', '--limit', '1')
      expect(r.status).toBe(0)
      const tasks = JSON.parse(r.stdout)
      expect(tasks).toHaveLength(1)
    })
  })

  // --- slay tasks create ---

  test.describe('slay tasks create', () => {
    test('creates task and UI updates automatically via REST notify', async ({ mainWindow }) => {
      const title = `CLI created ${Date.now()}`
      const r = runCli('tasks', 'create', title, '--project', 'cli test')
      expect(r.status).toBe(0)

      // CLI POSTs /api/notify → tasks:changed → refreshData → React re-renders
      await expect(mainWindow.getByText(title)).toBeVisible({ timeout: 10_000 })
    })

    test('created task has provider_config with default flags', async ({ mainWindow }) => {
      const title = `CLI flags ${Date.now()}`
      const r = runCli('tasks', 'create', title, '--project', 'cli test')
      expect(r.status).toBe(0)

      // Wait for notify → refreshData so getTask can find it
      await expect(mainWindow.getByText(title)).toBeVisible({ timeout: 10_000 })

      const tasks = (await mainWindow.evaluate(() =>
        window.getTrpcVanillaClient().task.getAll.query()
      )) as {
        title: string
        agent_id: string
        provider_config: Record<string, { flags?: string }>
      }[]
      const task = tasks.find((t) => t.title === title)!
      expect(task).toBeTruthy()
      expect(task.agent_id).toBeTruthy()
      expect(task.provider_config).toBeTruthy()
      expect(task.provider_config['claude-code']?.flags).toContain(
        '--allow-dangerously-skip-permissions'
      )
      expect(task.provider_config['codex']?.flags).toContain('--sandbox workspace-write')
    })

    test('UI updates when CLI runs with no on-disk anchor at all', async ({ mainWindow }) => {
      const title = `CLI no-root ${Date.now()}`
      // The CLI must need NOTHING but the hub address: no SLAYZONE_ROOT, so it
      // cannot derive a storage dir, open a database, or read `settings.server_port`.
      // This replaces a test that asserted the opposite (that the CLI discovers the
      // port THROUGH the DB) — that was the production path until the sidecar took
      // a fixed port; the database is no longer on it at all.
      const { SLAYZONE_ROOT: _root, ...envNoRoot } = cliEnv(rootDir)
      const r = spawnSync('node', [SLAY_JS, 'tasks', 'create', title, '--project', 'cli test'], {
        env: envNoRoot,
        encoding: 'utf8'
      })
      expect(r.status).toBe(0)

      // …and it still notifies the app on its own (POST /api/notify).
      await expect(mainWindow.getByText(title)).toBeVisible({ timeout: 10_000 })
    })

    test('exits non-zero and mentions --project when flag is missing', () => {
      const r = runCli('tasks', 'create', 'No project task')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('--project')
    })

    test('--external-id deduplicates within a project', () => {
      const extId = `dedup-${Date.now()}`
      const title = `CLI dedup first ${extId}`

      const r1 = runCli('tasks', 'create', title, '--project', 'cli test', '--external-id', extId)
      expect(r1.status).toBe(0)
      expect(r1.stdout).toContain('Created:')

      // Same external-id → skip
      const r2 = runCli(
        'tasks',
        'create',
        'CLI dedup second',
        '--project',
        'cli test',
        '--external-id',
        extId
      )
      expect(r2.status).toBe(0)
      expect(r2.stdout).toContain('Exists:')
      expect(r2.stdout).toContain(title)
    })

    test('--external-id allows same id in different projects', () => {
      const extId = `cross-proj-${Date.now()}`
      const projName = `CLI dedup proj ${Date.now()}`
      runCli('projects', 'create', projName, '--path', TEST_PROJECT_PATH)

      const r1 = runCli(
        'tasks',
        'create',
        'Task in proj1',
        '--project',
        'cli test',
        '--external-id',
        extId
      )
      expect(r1.status).toBe(0)
      expect(r1.stdout).toContain('Created:')

      const r2 = runCli(
        'tasks',
        'create',
        'Task in proj2',
        '--project',
        projName,
        '--external-id',
        extId
      )
      expect(r2.status).toBe(0)
      expect(r2.stdout).toContain('Created:')
    })

    test('--external-provider namespaces dedup', () => {
      const extId = `provider-${Date.now()}`

      const r1 = runCli(
        'tasks',
        'create',
        'CLI provider task',
        '--project',
        'cli test',
        '--external-id',
        extId,
        '--external-provider',
        'email'
      )
      expect(r1.status).toBe(0)
      expect(r1.stdout).toContain('Created:')

      // Same external-id, different provider → creates
      const r2 = runCli(
        'tasks',
        'create',
        'CLI provider task 2',
        '--project',
        'cli test',
        '--external-id',
        extId,
        '--external-provider',
        'calendar'
      )
      expect(r2.status).toBe(0)
      expect(r2.stdout).toContain('Created:')

      // Same external-id + same provider → dedup
      const r3 = runCli(
        'tasks',
        'create',
        'CLI provider task 3',
        '--project',
        'cli test',
        '--external-id',
        extId,
        '--external-provider',
        'email'
      )
      expect(r3.status).toBe(0)
      expect(r3.stdout).toContain('Exists:')
    })
  })

  // --- slay projects list ---

  test.describe('slay projects list', () => {
    test('lists projects with task counts', () => {
      const r = runCli('projects', 'list')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI Test')
    })

    test('--json outputs valid JSON array', () => {
      const r = runCli('projects', 'list', '--json')
      expect(r.status).toBe(0)
      const projects = JSON.parse(r.stdout)
      expect(Array.isArray(projects)).toBe(true)
      expect(projects.some((p: { name: string }) => p.name === 'CLI Test')).toBe(true)
    })
  })

  // --- slay projects create ---

  test.describe('slay projects create', () => {
    test('creates project with path and color', () => {
      const name = `CLI project ${Date.now()}`
      const projectPath = path.join(TEST_PROJECT_PATH, `cli-project-${Date.now()}`)

      const createdResult = runCli(
        'projects',
        'create',
        name,
        '--path',
        projectPath,
        '--color',
        '#22c55e',
        '--json'
      )
      expect(createdResult.status).toBe(0)
      const created = JSON.parse(createdResult.stdout) as {
        name: string
        color: string
        path: string | null
      }

      expect(created.name).toBe(name)
      expect(created.color).toBe('#22c55e')
      expect(created.path).toBe(projectPath)
      expect(fs.existsSync(projectPath)).toBe(true)
      expect(fs.statSync(projectPath).isDirectory()).toBe(true)

      const listResult = runCli('projects', 'list', '--json')
      const projects = JSON.parse(listResult.stdout) as Array<{ name: string }>
      expect(projects.some((p) => p.name === name)).toBe(true)
    })

    test('exits non-zero for invalid color value', () => {
      const r = runCli('projects', 'create', `Invalid color ${Date.now()}`, '--color', '#0f0')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('Expected format: #RRGGBB')
    })
  })

  // --- slay tasks update ---

  test.describe('slay tasks update', () => {
    test('updates task title', () => {
      const r0 = runCli('tasks', 'list', '--project', 'cli test', '--json')
      const tasks = JSON.parse(r0.stdout)
      const task = tasks.find((t: { title: string }) => t.title === 'CLI seeded todo task')
      const r = runCli('tasks', 'update', task.id.slice(0, 8), '--title', 'CLI renamed task')
      expect(r.status).toBe(0)
      const r2 = runCli('tasks', 'list', '--json')
      expect(
        JSON.parse(r2.stdout).some((t: { title: string }) => t.title === 'CLI renamed task')
      ).toBe(true)
    })

    test('updates task status', () => {
      const r0 = runCli('tasks', 'list', '--json')
      const tasks = JSON.parse(r0.stdout)
      const task = tasks.find((t: { title: string }) => t.title === 'CLI seeded in progress task')
      const r = runCli('tasks', 'update', task.id.slice(0, 8), '--status', 'review')
      expect(r.status).toBe(0)
      const r2 = runCli('tasks', 'list', '--status', 'review', '--json')
      expect(
        JSON.parse(r2.stdout).some(
          (t: { title: string }) => t.title === 'CLI seeded in progress task'
        )
      ).toBe(true)
    })

    test('exits non-zero with no options', () => {
      const r = runCli('tasks', 'update', 'xxxxxxxx')
      expect(r.status).not.toBe(0)
    })

    test('exits non-zero on unknown id prefix', () => {
      const r = runCli('tasks', 'update', 'xxxxxxxx', '--status', 'todo')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('not found')
    })
  })

  // --- slay tasks archive ---

  test.describe('slay tasks archive', () => {
    test('archives task and it disappears from list', () => {
      const title = `CLI archive test ${Date.now()}`
      runCli('tasks', 'create', title, '--project', 'cli test')
      const r0 = runCli('tasks', 'list', '--json')
      const task = JSON.parse(r0.stdout).find((t: { title: string }) => t.title === title)
      expect(task).toBeDefined()

      const r = runCli('tasks', 'archive', task.id.slice(0, 8))
      expect(r.status).toBe(0)

      const r2 = runCli('tasks', 'list', '--json')
      expect(JSON.parse(r2.stdout).some((t: { title: string }) => t.title === title)).toBe(false)
    })
  })

  // --- slay tasks delete ---

  test.describe('slay tasks delete', () => {
    test('deletes task permanently', () => {
      const title = `CLI delete test ${Date.now()}`
      runCli('tasks', 'create', title, '--project', 'cli test')
      const r0 = runCli('tasks', 'list', '--json')
      const task = JSON.parse(r0.stdout).find((t: { title: string }) => t.title === title)
      expect(task).toBeDefined()

      const r = runCli('tasks', 'delete', task.id.slice(0, 8))
      expect(r.status).toBe(0)

      const r2 = runCli('tasks', 'list', '--json')
      expect(JSON.parse(r2.stdout).some((t: { title: string }) => t.title === title)).toBe(false)
    })

    test('exits non-zero on unknown id prefix', () => {
      const r = runCli('tasks', 'delete', 'xxxxxxxx')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('not found')
    })
  })

  // --- slay tasks done ---

  test.describe('slay tasks done', () => {
    test('marks task done and UI updates automatically via REST notify', async ({ mainWindow }) => {
      const s = seed(mainWindow)
      const task = await s.createTask({
        projectId,
        title: 'Task to complete via CLI',
        status: 'todo'
      })
      await s.refreshData()
      // Locate the todo column by its w-72 class + heading; task should be visible there
      const todoCol = mainWindow
        .locator('div.w-72')
        .filter({ has: mainWindow.locator('h3', { hasText: 'Todo' }) })
      await expect(todoCol.getByText('Task to complete via CLI')).toBeVisible({ timeout: 5_000 })

      const r = runCli('tasks', 'done', task.id.slice(0, 8))
      expect(r.status).toBe(0)

      // CLI POSTs /api/notify → tasks:changed → refreshData → task moves from todo to done column
      await expect(todoCol.getByText('Task to complete via CLI')).not.toBeVisible({
        timeout: 5_000
      })
    })

    test('exits non-zero on unknown id prefix', () => {
      const r = runCli('tasks', 'done', 'xxxxxxxx')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('not found')
    })
  })

  // --- slay processes ---

  test.describe('slay processes', () => {
    let processId = ''

    // Seed processes through the production path: renderer → tRPC → side-car
    // process manager (the same registry the CLI reads via /api/processes). The
    // old __spawnProcess main-process global spawned into the HOST's manager,
    // which post-slice-9 is a different, uninitialized registry than the
    // side-car's — so the CLI never saw the seeded processes.
    const spawnViaSidecar = (
      page: import('@playwright/test').Page,
      label: string,
      command: string
    ): Promise<string> =>
      page.evaluate(
        ({ label, command, cwd }) =>
          window.getTrpcVanillaClient().processes.spawn.mutate({
            projectId: null,
            taskId: null,
            label,
            command,
            cwd,
            autoRestart: false
          }) as Promise<string>,
        // Processes run on the computer, which refuses a cwd outside its folders
        // (`/tmp` is outside `$HOME`); the test project is inside.
        { label, command, cwd: TEST_PROJECT_PATH }
      )

    test.beforeAll(async ({ mainWindow }) => {
      processId = await spawnViaSidecar(mainWindow, 'CLI test process', 'echo hello-from-slay-cli')
      // Give it a moment to produce output
      await new Promise((r) => setTimeout(r, 300))
    })

    const runProcessesCli = (...args: string[]) =>
      spawnSync('node', [SLAY_JS, ...args], {
        env: cliEnv(rootDir),
        encoding: 'utf8'
      })

    test('lists processes', () => {
      const r = runProcessesCli('processes', 'list')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI test process')
    })

    test('--json outputs valid JSON array', () => {
      const r = runProcessesCli('processes', 'list', '--json')
      expect(r.status).toBe(0)
      const procs = JSON.parse(r.stdout)
      expect(Array.isArray(procs)).toBe(true)
      expect(procs.some((p: { label: string }) => p.label === 'CLI test process')).toBe(true)
    })

    test('shows logs for a process', () => {
      const r = runProcessesCli('processes', 'logs', processId.slice(0, 8))
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('hello-from-slay-cli')
    })

    test('logs exits non-zero on unknown id prefix', () => {
      const r = runProcessesCli('processes', 'logs', 'xxxxxxxx')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('not found')
    })

    test('exits non-zero when the server is not reachable', () => {
      // Point the CLI at a port nothing listens on. This used to be expressed by
      // seeding a throwaway ROOT whose DB carried `settings.server_port = 1`; with
      // the database off the discovery path there is no file to seed, and the
      // condition under test ("the target does not answer") is stated directly.
      const r = spawnSync('node', [SLAY_JS, 'processes', 'list'], {
        env: { ...cliEnv(rootDir), SLAYZONE_HUB_ADDRESS: '127.0.0.1:1' },
        encoding: 'utf8'
      })
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('Could not connect')
    })

    test('remove stops and removes a process', () => {
      // Remove the 'CLI test process' seeded in beforeAll (via the side-car), then
      // verify it is gone from the side-car's process list.
      const freshId = runProcessesCli('processes', 'list', '--json')
      const before = JSON.parse(freshId.stdout) as { id: string; label: string }[]
      expect(before.some((p) => p.label === 'CLI test process')).toBe(true)

      const target = before.find((p) => p.label === 'CLI test process')!
      const r = runProcessesCli('processes', 'remove', target.id.slice(0, 8))
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('Removed:')

      const after = JSON.parse(runProcessesCli('processes', 'list', '--json').stdout) as {
        id: string
      }[]
      expect(after.some((p) => p.id === target.id)).toBe(false)
    })

    test('remove exits non-zero on unknown id', () => {
      const r = runProcessesCli('processes', 'remove', 'xxxxxxxx')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('not found')
    })

    test('follow prints buffer for a finished process and exits', async ({ mainWindow }) => {
      // Spawn a process that finishes quickly (renderer → tRPC → side-car manager)
      const followId = await spawnViaSidecar(
        mainWindow,
        'CLI follow test',
        'echo follow-output-marker'
      )
      // Wait for it to complete
      await new Promise((r) => setTimeout(r, 400))

      const r = runProcessesCli('processes', 'follow', followId.slice(0, 8))
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('follow-output-marker')
    })

    test('follow exits non-zero on unknown id', () => {
      const r = runProcessesCli('processes', 'follow', 'xxxxxxxx')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('not found')
    })

    // stop keeps the row; start brings it back under the same id with a new pid;
    // restart replaces the run; failures exit non-zero.
    test('stop / start / restart keep the process tracked', async ({ mainWindow }) => {
      const id = await spawnViaSidecar(mainWindow, 'lifecycle test', 'sleep 60')
      const short = id.slice(0, 8)
      const row = () =>
        (
          JSON.parse(runProcessesCli('processes', 'list', '--json').stdout) as {
            id: string
            status: string
            pid: number | null
          }[]
        ).find((p) => p.id === id)
      try {
        const firstPid = row()!.pid
        expect(firstPid).not.toBeNull()

        const busy = runProcessesCli('processes', 'start', short)
        expect(busy.status).not.toBe(0)
        expect(busy.stderr).toContain('already running')

        const stopped = runProcessesCli('processes', 'stop', short)
        expect(stopped.status, stopped.stderr).toBe(0)
        expect(stopped.stdout).toContain('Stopped:')
        expect(row()).toMatchObject({ status: 'stopped', pid: null })

        const started = runProcessesCli(
          'processes',
          'start',
          short,
          '--wait',
          '--settle',
          '500',
          '--json'
        )
        expect(started.status, started.stderr).toBe(0)
        const startedOut = JSON.parse(started.stdout) as { id: string; pid: number }
        expect(startedOut.id).toBe(id)
        expect(startedOut.pid).toBeGreaterThan(0)
        expect(startedOut.pid).not.toBe(firstPid)
        expect(row()).toMatchObject({ status: 'running', pid: startedOut.pid })

        const restarted = runProcessesCli('processes', 'restart', short)
        expect(restarted.status, restarted.stderr).toBe(0)
        const newPid = Number(restarted.stdout.match(/pid (\d+)/)?.[1])
        expect(newPid).toBeGreaterThan(0)
        expect(newPid).not.toBe(startedOut.pid)
        expect(row()).toMatchObject({ status: 'running', pid: newPid })
      } finally {
        runProcessesCli('processes', 'remove', short)
      }
    })

    test('start --wait exits non-zero when the process dies', async ({ mainWindow }) => {
      const id = await spawnViaSidecar(mainWindow, 'dies test', 'echo dying; exit 3')
      try {
        const r = runProcessesCli(
          'processes',
          'restart',
          id.slice(0, 8),
          '--wait',
          '--settle',
          '1500'
        )
        expect(r.status).not.toBe(0)
        expect(r.stderr).toContain('did not stay up')
        expect(r.stderr).toContain('dying')
      } finally {
        runProcessesCli('processes', 'remove', id.slice(0, 8))
      }
    })

    test('spawns command via user shell and captures output', async ({ mainWindow }) => {
      const id = await spawnViaSidecar(mainWindow, 'shell test', 'echo "hello from $SHELL"')
      await new Promise((r) => setTimeout(r, 500))

      const r = runProcessesCli('processes', 'logs', id.slice(0, 8))
      expect(r.status).toBe(0)
      // Verifies command runs through a real shell (variable expansion works)
      expect(r.stdout).toContain('hello from /')

      runProcessesCli('processes', 'remove', id.slice(0, 8))
    })

    test('process inherits enriched PATH even with bare shell and minimal env', async ({
      mainWindow
    }) => {
      // Simulate a system where the spawning shell does NOT enrich PATH
      // (e.g. /bin/sh on Linux). The side-car process manager injects its
      // cached enrichedPath into the spawned process env regardless. (The
      // process spawns in the side-car, a separate OS process, so poking the
      // host's process.env.PATH no longer simulates anything — the bare-shell
      // override is what proves the manager, not the shell, supplies the PATH.)
      const fakeShell = path.join(os.tmpdir(), 'slayzone-test-bare-shell.sh')
      fs.writeFileSync(
        fakeShell,
        [
          '#!/bin/bash',
          'while [ $# -gt 0 ] && [ "$1" != "-c" ]; do shift; done',
          'if [ "$1" = "-c" ]; then shift; exec /bin/sh -c "$*"; fi'
        ].join('\n'),
        { mode: 0o755 }
      )

      await mainWindow.evaluate(
        (shell: string) =>
          window.getTrpcVanillaClient().pty.setShellOverride.mutate({ value: shell }),
        fakeShell
      )

      try {
        const id = await spawnViaSidecar(mainWindow, 'path test', 'echo "PROC_PATH=$PATH"')
        await new Promise((r) => setTimeout(r, 1500))

        const r = runProcessesCli('processes', 'logs', id.slice(0, 8))
        expect(r.status).toBe(0)
        const match = r.stdout.match(/PROC_PATH=(.+)/)
        expect(match).toBeTruthy()
        expect(match![1].split(':').length).toBeGreaterThan(2)

        runProcessesCli('processes', 'remove', id.slice(0, 8))
      } finally {
        await mainWindow.evaluate(() =>
          window.getTrpcVanillaClient().pty.setShellOverride.mutate({ value: null })
        )
        try {
          fs.unlinkSync(fakeShell)
        } catch {}
      }
    })
  })

  // --- slay tasks subtasks ---

  test.describe('slay tasks subtasks + subtask-add + search', () => {
    let parentTaskId = ''

    test.beforeAll(async ({ mainWindow }) => {
      const s = seed(mainWindow)
      const parent = await s.createTask({ projectId, title: 'CLI subtask parent', status: 'todo' })
      parentTaskId = parent.id
      // Create a subtask via the API
      await (mainWindow.evaluate as (fn: (d: unknown) => unknown, d: unknown) => Promise<unknown>)(
        (d) =>
          window
            .getTrpcVanillaClient()
            .task.create.mutate(
              d as Parameters<
                ReturnType<typeof window.getTrpcVanillaClient>['task']['create']['mutate']
              >[0]
            ),
        { projectId, title: 'CLI seeded subtask', status: 'todo', parentId: parent.id }
      )
      await s.refreshData()
    })

    test('subtasks lists subtasks of a task', () => {
      const r = runCli('tasks', 'subtasks', parentTaskId.slice(0, 8))
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI seeded subtask')
    })

    test('subtasks --json outputs array', () => {
      const r = runCli('tasks', 'subtasks', parentTaskId.slice(0, 8), '--json')
      expect(r.status).toBe(0)
      const subtasks = JSON.parse(r.stdout)
      expect(Array.isArray(subtasks)).toBe(true)
      expect(subtasks.some((t: { title: string }) => t.title === 'CLI seeded subtask')).toBe(true)
    })

    /** Titles of the parent's subtasks, as the CLI reports them in JSON. */
    const listSubtaskTitles = (): string[] => {
      const listed = runCli('tasks', 'subtasks', parentTaskId.slice(0, 8), '--json')
      expect(listed.status).toBe(0)
      return (JSON.parse(listed.stdout) as Array<{ title: string }>).map((t) => t.title)
    }

    test('subtask-add attaches the new subtask to the --parent prefix', () => {
      const title = `CLI explicit-parent subtask ${Date.now()}`
      const created = runCli('tasks', 'subtask-add', title, '--parent', parentTaskId.slice(0, 8))
      expect(created.status).toBe(0)
      expect(created.stdout).toContain('Created subtask:')
      expect(listSubtaskTitles()).toContain(title)
    })

    test('subtask-add without --parent falls back to $SLAYZONE_TASK_ID', () => {
      const title = `CLI env-parent subtask ${Date.now()}`
      // runCli strips SLAYZONE_TASK_ID, so launch the CLI with it set explicitly.
      const env: Record<string, string> = {
        ...cliEnv(rootDir),
        SLAYZONE_TASK_ID: parentTaskId
      }
      delete env.SLAYZONE_PROJECT_ID
      const created = spawnSync('node', [SLAY_JS, 'tasks', 'subtask-add', title], {
        env,
        encoding: 'utf8'
      })
      expect(created.status, created.stderr).toBe(0)
      expect(created.stdout).toContain('Created subtask:')
      expect(listSubtaskTitles()).toContain(title)
    })

    test('subtask-add --external-id deduplicates', () => {
      const extId = `sub-dedup-${Date.now()}`
      const title = `CLI subtask dedup ${extId}`

      const r1 = runCli(
        'tasks',
        'subtask-add',
        title,
        '--parent',
        parentTaskId.slice(0, 8),
        '--external-id',
        extId
      )
      expect(r1.status).toBe(0)
      expect(r1.stdout).toContain('Created subtask:')

      const r2 = runCli(
        'tasks',
        'subtask-add',
        'duplicate',
        '--parent',
        parentTaskId.slice(0, 8),
        '--external-id',
        extId
      )
      expect(r2.status).toBe(0)
      expect(r2.stdout).toContain('Exists:')
      expect(r2.stdout).toContain(title)
    })

    test('subtask-add snapshots default provider flags into provider_config', async ({
      mainWindow
    }) => {
      const title = `CLI provider-flags subtask ${Date.now()}`
      const created = runCli('tasks', 'subtask-add', title, '--parent', parentTaskId.slice(0, 8))
      expect(created.status).toBe(0)

      const children = await mainWindow.evaluate(
        (parentId: string) => window.getTrpcVanillaClient().task.getSubTasks.query({ parentId }),
        parentTaskId
      )
      const sub = children.find((t) => t.title === title)
      expect(sub, `subtask "${title}" not returned by task.getSubTasks`).toBeTruthy()

      const cfg = sub!.provider_config as Record<string, { flags?: string } | undefined>
      expect(cfg['claude-code']?.flags ?? '').toContain('--allow-dangerously-skip-permissions')
      expect(cfg['codex']?.flags ?? '').toContain('--sandbox workspace-write')
    })

    test('search finds tasks by title', () => {
      const r = runCli('tasks', 'search', 'CLI seeded done')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('CLI seeded done task')
    })

    test('search --json returns array', () => {
      const r = runCli('tasks', 'search', 'CLI seeded done', '--json')
      expect(r.status).toBe(0)
      const tasks = JSON.parse(r.stdout)
      expect(Array.isArray(tasks)).toBe(true)
      expect(tasks.length).toBeGreaterThan(0)
    })

    test('search with no match returns empty', () => {
      const r = runCli('tasks', 'search', 'xyzzy-no-match-ever-12345', '--json')
      expect(r.status).toBe(0)
      expect(JSON.parse(r.stdout)).toHaveLength(0)
    })
  })

  // --- slay tasks artifacts (metadata commands routed through the app's REST) ---
  // Wave-3.5: list/mkdir/rmdir/mvdir/mv now hit the running app over REST; the
  // full lifecycle here proves they still work against the live app. create is
  // disk-local (content path) and seeds the artifact these operate on.
  test.describe('slay tasks artifacts', () => {
    let artifactTaskId = ''
    let folderId = ''
    let childFolderId = ''
    let artifactId = ''

    test('mkdir creates a root folder via REST', async ({ mainWindow }) => {
      const s = seed(mainWindow)
      const task = await s.createTask({ projectId, title: 'CLI artifacts task', status: 'todo' })
      artifactTaskId = task.id
      const r = runCli('tasks', 'artifacts', 'mkdir', 'Docs', '--task', artifactTaskId, '--json')
      expect(r.status).toBe(0)
      const folder = JSON.parse(r.stdout) as { id: string; name: string; parent_id: string | null }
      expect(folder.name).toBe('Docs')
      expect(folder.parent_id).toBeNull()
      folderId = folder.id
    })

    test('mkdir --parent creates a child folder via REST', () => {
      const r = runCli(
        'tasks',
        'artifacts',
        'mkdir',
        'Sub',
        '--task',
        artifactTaskId,
        '--parent',
        folderId.slice(0, 8),
        '--json'
      )
      expect(r.status).toBe(0)
      const folder = JSON.parse(r.stdout) as { id: string; parent_id: string | null }
      expect(folder.parent_id).toBe(folderId)
      childFolderId = folder.id
    })

    test('create (disk-local) seeds an artifact', () => {
      const r = spawnSync(
        'node',
        [SLAY_JS, 'tasks', 'artifacts', 'create', 'notes.md', '--task', artifactTaskId, '--json'],
        {
          env: (() => {
            const env: Record<string, string> = cliEnv(rootDir)
            delete env.SLAYZONE_PROJECT_ID
            delete env.SLAYZONE_TASK_ID
            return env
          })(),
          encoding: 'utf8',
          input: '# hello'
        }
      )
      expect(r.status).toBe(0)
      const artifact = JSON.parse(r.stdout) as { id: string; title: string }
      expect(artifact.title).toBe('notes.md')
      artifactId = artifact.id
    })

    test('list returns folders + artifacts via REST', () => {
      const r = runCli('tasks', 'artifacts', 'list', artifactTaskId, '--json')
      expect(r.status).toBe(0)
      const out = JSON.parse(r.stdout) as {
        folders: { id: string }[]
        artifacts: { id: string }[]
      }
      expect(out.folders.map((f) => f.id).sort()).toEqual([folderId, childFolderId].sort())
      expect(out.artifacts.map((a) => a.id)).toContain(artifactId)
    })

    test('mv moves an artifact into a folder via REST', () => {
      const r = runCli(
        'tasks',
        'artifacts',
        'mv',
        artifactId.slice(0, 8),
        '--folder',
        childFolderId.slice(0, 8)
      )
      expect(r.status).toBe(0)
      expect(r.stdout.trim()).toBe(`Moved: ${artifactId.slice(0, 8)} -> Sub`)
    })

    test('mvdir moves a folder to root via REST', () => {
      const r = runCli('tasks', 'artifacts', 'mvdir', childFolderId.slice(0, 8), '--parent', 'root')
      expect(r.status).toBe(0)
      expect(r.stdout.trim()).toBe(`Moved folder: ${childFolderId.slice(0, 8)} -> root`)
    })

    test('rmdir deletes a folder via REST', () => {
      const r = runCli('tasks', 'artifacts', 'rmdir', childFolderId.slice(0, 8), '--json')
      expect(r.status).toBe(0)
      const out = JSON.parse(r.stdout) as { deleted: string }
      expect(out.deleted).toBe(childFolderId)
    })

    test('list unknown task exits non-zero (REST 404)', () => {
      const r = runCli('tasks', 'artifacts', 'list', 'ffffffff', '--json')
      expect(r.status).not.toBe(0)
      expect(r.stderr).toContain('Task not found')
    })
  })

  // --- slay completions ---

  test.describe('slay completions', () => {
    test('fish completions exits 0 and contains complete -c slay', () => {
      const r = runCli('completions', 'fish')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('complete -c slay')
    })

    test('zsh completions exits 0 and contains compdef', () => {
      const r = runCli('completions', 'zsh')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('compdef _slay slay')
    })

    test('bash completions exits 0 and contains complete -F', () => {
      const r = runCli('completions', 'bash')
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('complete -F _slay_completions slay')
    })

    test('unknown shell exits non-zero', () => {
      const r = runCli('completions', 'powershell')
      expect(r.status).not.toBe(0)
    })
  })
})

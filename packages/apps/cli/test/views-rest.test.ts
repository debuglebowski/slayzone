/**
 * `slay views` → REST, end to end through the built CLI: list views, and a view's
 * artifacts — create (stdin and --copy-from), list, read, write (a new version), mkdir
 * and a file in it, upload, search, versions, delete — the way an orchestrator keeps a
 * daily brief in a view (docs/plans/spaces-and-views.md, phase 2).
 * Needs dist/slay.js (`pnpm --filter @slayzone/cli build`); skipped without it.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/cli/test/views-rest.test.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { spawn } from 'node:child_process'
import express from 'express'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, test } from 'vitest'
import { createSlayzoneDbAdapter } from '../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../shared/test-utils/rest-harness.js'
import { DB_PRAGMAS, getDbName, getStorageDir } from '../../../shared/platform/src/index.js'
import { registerRestApi } from '../../../apps/api/src/http/rest-api/index.js'

const SLAY_BIN = path.resolve(import.meta.dirname, '../dist/slay.js')
const HAS_SLAY_BIN = fs.existsSync(SLAY_BIN)
if (!HAS_SLAY_BIN) console.error('SKIP: dist/slay.js not built.')

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-cli-views-'))
// The REST artifact store roots its files at this process's storage dir.
process.env.SLAYZONE_ROOT = tmpDir
const storageDir = getStorageDir()
fs.mkdirSync(storageDir, { recursive: true })
const db = new Database(path.join(storageDir, getDbName(false)))
for (const pragma of DB_PRAGMAS) db.pragma(pragma)
const mod = await import(
  path.resolve(import.meta.dirname, '../../../shared/db-migrations/src/migrations.ts')
)
mod.runMigrations(db)
const slayDb = createSlayzoneDbAdapter(db)

// The hub's operator (no login) has two views.
db.prepare("INSERT INTO settings (key, value) VALUES ('viewState', ?)").run(
  JSON.stringify({
    tabs: [],
    views: [
      { id: 'view-cmd', name: 'Command center', icon: 'grid', preset: 'blank' },
      { id: 'view-ops', name: 'Ops', icon: 'list', preset: 'blank' }
    ]
  })
)

const notified: string[][] = []
const app = express()
app.use(express.json())
registerRestApi(app, {
  db: slayDb,
  notifyRenderer: (change) => {
    notified.push([...(change?.taskIds ?? [])])
  }
})
const rest = await mountRestApp(app)

afterAll(async () => {
  await rest.close()
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

interface CliResult {
  exitCode: number | null
  stdout: string
  stderr: string
}
function runCli(args: string[], stdin?: string): Promise<CliResult> {
  return new Promise((resolve) => {
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      SLAYZONE_ROOT: tmpDir,
      SLAYZONE_DEV: '1',
      SLAYZONE_HUB_ADDRESS: `127.0.0.1:${rest.port}`
    }
    delete env.SLAYZONE_TASK_ID
    delete env.SLAYZONE_AGENT_ID
    const p = spawn('node', [SLAY_BIN, ...args], {
      env,
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    p.stdout.on('data', (d) => {
      stdout += d.toString()
    })
    p.stderr.on('data', (d) => {
      stderr += d.toString()
    })
    if (stdin !== undefined) p.stdin!.end(stdin)
    p.on('close', (code) => resolve({ exitCode: code, stdout, stderr }))
  })
}

interface ArtifactJson {
  id: string
  task_id: string
  owner_kind: string
  title: string
  folder_id: string | null
}

describe.skipIf(!HAS_SLAY_BIN)('slay views', () => {
  let brief: ArtifactJson

  test('views list: table and --json', async () => {
    const table = await runCli(['views', 'list'])
    expect(table.exitCode, table.stderr).toBe(0)
    expect(table.stdout).toContain('Command center')
    expect(table.stdout).toContain('view-ops')
    const json = await runCli(['views', 'list', '--json'])
    expect(JSON.parse(json.stdout)).toEqual([
      {
        id: 'view-cmd',
        name: 'Command center',
        icon: 'grid',
        projectIds: [],
        scope: null,
        artifactCount: 0
      },
      { id: 'view-ops', name: 'Ops', icon: 'list', projectIds: [], scope: null, artifactCount: 0 }
    ])
  })

  test('create from stdin into a view named by its name', async () => {
    const res = await runCli(
      ['views', 'artifacts', 'create', 'daily-brief.md', '--view', 'command center', '--json'],
      '# Daily brief\n\nv0.9.2 is tagged.\n'
    )
    expect(res.exitCode, res.stderr).toBe(0)
    brief = JSON.parse(res.stdout) as ArtifactJson
    expect(brief).toMatchObject({ title: 'daily-brief.md', owner_kind: 'view', folder_id: null })
    expect(notified.some((ids) => ids.includes(brief.task_id))).toBe(true)
  })

  test('list and read', async () => {
    const list = await runCli(['views', 'artifacts', 'list', 'view-cmd', '--json'])
    expect(list.exitCode, list.stderr).toBe(0)
    const data = JSON.parse(list.stdout) as { artifacts: ArtifactJson[]; folders: unknown[] }
    expect(data.artifacts.map((a) => a.id)).toEqual([brief.id])
    const table = await runCli(['views', 'artifacts', 'list', 'Command'])
    expect(table.stdout).toContain('daily-brief.md')
    const read = await runCli(['views', 'artifacts', 'read', brief.id.slice(0, 8)])
    expect(read.exitCode, read.stderr).toBe(0)
    expect(read.stdout).toBe('# Daily brief\n\nv0.9.2 is tagged.\n')
  })

  test('write replaces the content as a new version', async () => {
    const res = await runCli(
      ['views', 'artifacts', 'write', brief.id.slice(0, 8)],
      '# Daily brief\n\nApple review pending.\n'
    )
    expect(res.exitCode, res.stderr).toBe(0)
    expect(res.stdout).toMatch(/^Written: .{8} {2}daily-brief\.md {2}v2/)
    const read = await runCli(['views', 'artifacts', 'read', brief.id])
    expect(read.stdout).toBe('# Daily brief\n\nApple review pending.\n')
    const versions = await runCli(['views', 'artifacts', 'versions', 'list', brief.id, '--json'])
    expect((JSON.parse(versions.stdout) as unknown[]).length).toBe(2)
  })

  test('mkdir, a file in the folder, upload, search', async () => {
    const mkdir = await runCli(['views', 'artifacts', 'mkdir', 'notes', '--view', 'Ops', '--json'])
    expect(mkdir.exitCode, mkdir.stderr).toBe(0)
    const folder = JSON.parse(mkdir.stdout) as { id: string; owner_kind: string }
    expect(folder.owner_kind).toBe('view')
    const inFolder = await runCli(
      [
        'views',
        'artifacts',
        'create',
        'checklist.md',
        '--view',
        'Ops',
        '--folder',
        folder.id.slice(0, 8),
        '--json'
      ],
      '- [x] Bump the version\n- [ ] Tag and push\n'
    )
    expect(inFolder.exitCode, inFolder.stderr).toBe(0)
    expect((JSON.parse(inFolder.stdout) as ArtifactJson).folder_id).toBe(folder.id)

    const file = path.join(tmpDir, 'hub-status.html')
    fs.writeFileSync(file, '<h1>Hub status</h1>')
    const upload = await runCli([
      'views',
      'artifacts',
      'upload',
      file,
      '--view',
      'view-ops',
      '--json'
    ])
    expect(upload.exitCode, upload.stderr).toBe(0)
    expect(JSON.parse(upload.stdout)).toMatchObject({
      title: 'hub-status.html',
      owner_kind: 'view'
    })

    const tree = await runCli(['views', 'artifacts', 'list', 'Ops', '--tree'])
    expect(tree.stdout).toContain('notes/')
    expect(tree.stdout).toContain('  checklist.md')

    const search = await runCli(['views', 'artifacts', 'search', 'tag', '--view', 'Ops', '--json'])
    expect(search.exitCode, search.stderr).toBe(0)
    expect((JSON.parse(search.stdout) as { title: string }[]).map((r) => r.title)).toEqual([
      'checklist.md'
    ])
    const views = JSON.parse((await runCli(['views', 'list', '--json'])).stdout) as {
      id: string
      artifactCount: number
    }[]
    expect(views.map((v) => [v.id, v.artifactCount])).toEqual([
      ['view-cmd', 1],
      ['view-ops', 2]
    ])
  })

  test('delete', async () => {
    const res = await runCli(['views', 'artifacts', 'delete', brief.id.slice(0, 8)])
    expect(res.exitCode, res.stderr).toBe(0)
    expect(res.stdout).toContain('Deleted:')
    const list = await runCli(['views', 'artifacts', 'list', 'view-cmd', '--json'])
    expect((JSON.parse(list.stdout) as { artifacts: unknown[] }).artifacts).toEqual([])
  })

  test('errors: an unknown view; a create without --view; no task-only commands', async () => {
    const missing = await runCli(['views', 'artifacts', 'list', 'nope'])
    expect(missing.exitCode).not.toBe(0)
    expect(missing.stderr).toContain('View not found: nope')
    const noView = await runCli(['views', 'artifacts', 'create', 'x.md'], 'x')
    expect(noView.exitCode).not.toBe(0)
    expect(noView.stderr).toContain("required option '--view <view>'")
    const moveToTask = await runCli(['views', 'artifacts', 'move-to-task', 'x'])
    expect(moveToTask.exitCode).not.toBe(0)
  })
})

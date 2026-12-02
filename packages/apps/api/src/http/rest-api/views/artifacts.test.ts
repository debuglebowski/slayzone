/**
 * REST: `slay views` — the caller's views and their artifacts
 * (docs/plans/spaces-and-views.md, phase 2: views own artifacts like tasks do).
 *
 * A view's artifacts are made through `/api/views/:view/…` and then are plain
 * artifacts: read, written, versioned and searched through the artifact routes. On a hub
 * with login a view is one user's: nobody else can name it, list it, or reach its files.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/views/artifacts.test.ts
 */
import { afterAll, describe, expect, test } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import express from 'express'
import { setAuthGate } from '@slayzone/trpc-server'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'

// The artifact store's on-disk root, BEFORE the routes load.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-view-artifacts-'))
process.env.SLAYZONE_ROOT = tmpRoot

const { registerViewRoutes } = await import('./artifacts.js')
const { registerArtifactsSearchRoute } = await import('../artifacts/search.js')
const { registerArtifactsContentRoutes } = await import('../artifacts/content.js')
const { registerArtifactsVersionsRoutes } = await import('../artifacts/versions.js')
const { registerArtifactsCrudRoutes } = await import('../artifacts/crud.js')
const { withOwnerGate } = await import('../owner-routes.js')
const { withAdminGate } = await import('../admin-routes.js')
const { bindRestPrincipal } = await import('../principal.js')

const h = await createTestHarness()
h.db.prepare("INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000')").run()
h.db.prepare("INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'Task')").run()

const notified: string[][] = []
const app = express()
app.use(express.json())
app.use((req, _res, next) => {
  const user = req.headers['x-test-user']
  if (typeof user === 'string')
    bindRestPrincipal(req, { userId: user, role: 'user', scopes: ['full'] })
  next()
})
const gated = withOwnerGate(withAdminGate(app), h.slayDb)
const deps = {
  db: h.slayDb,
  notifyRenderer: (change?: { taskIds?: readonly string[] }) => {
    notified.push([...(change?.taskIds ?? [])])
  }
}
// ORDER as index.ts: the fixed paths before `/api/artifacts/:id`.
registerArtifactsSearchRoute(gated, deps)
registerArtifactsContentRoutes(gated, deps)
registerArtifactsVersionsRoutes(gated, deps)
registerArtifactsCrudRoutes(gated, deps)
registerViewRoutes(gated, deps)
const rest = await mountRestApp(app)

afterAll(async () => {
  setAuthGate(() => false)
  await rest.close()
  h.cleanup()
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

/** A request as `user` (none: a hub without login's caller), JSON or raw bytes. */
async function call<T>(
  method: string,
  url: string,
  opts: { user?: string; json?: unknown; bytes?: string } = {}
): Promise<{ status: number; body: T }> {
  const res = await fetch(`${rest.url}${url}`, {
    method,
    headers: {
      ...(opts.user ? { 'x-test-user': opts.user } : {}),
      ...(opts.json !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.bytes !== undefined ? { 'content-type': 'application/octet-stream' } : {})
    },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.bytes
  })
  const text = await res.text()
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* raw content */
  }
  return { status: res.status, body: body as T }
}

const saveViews = (views: unknown[], userId?: string): void => {
  const value = JSON.stringify({ tabs: [], views })
  if (userId)
    h.db
      .prepare(
        "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, 'viewState', ?)"
      )
      .run(userId, value)
  else
    h.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('viewState', ?)").run(value)
}

interface Artifact {
  id: string
  task_id: string
  owner_kind: string
  title: string
  folder_id: string | null
}
type Ok<T> = { ok: boolean; data: T; error?: string }
type ViewRow = { id: string; name: string; artifactCount: number }
type Listing = {
  view: { id: string; name: string }
  folders: { id: string }[]
  artifacts: Artifact[]
}

describe('a hub without login: the operator’s views', () => {
  let brief: Artifact

  test('GET /api/views: the defaults until views were saved, then the saved ones', async () => {
    const before = await call<Ok<ViewRow[]>>('GET', '/api/views')
    expect(before.body.data.map((v) => v.id)).toEqual(['view-needs-me', 'view-overview'])
    saveViews([
      { id: 'view-cmd', name: 'Command center', icon: 'grid' },
      { id: 'view-ops', name: 'Ops', icon: 'list' }
    ])
    const after = await call<Ok<ViewRow[]>>('GET', '/api/views')
    expect(after.body.data).toEqual([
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

  test('a view with no artifacts lists empty', async () => {
    const res = await call<Ok<Listing>>('GET', '/api/views/command%20center/artifacts')
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({
      view: { id: 'view-cmd', name: 'Command center' },
      folders: [],
      artifacts: []
    })
  })

  test('POST /api/views/:view/artifacts: the body is the file; the view owns it', async () => {
    notified.length = 0
    const res = await call<Ok<Artifact>>(
      'POST',
      '/api/views/view-cmd/artifacts?title=daily-brief.md',
      {
        bytes: '# Daily brief\n\nShipped v0.9.2'
      }
    )
    expect(res.status, res.body.error).toBe(200)
    brief = res.body.data
    expect(brief).toMatchObject({ title: 'daily-brief.md', owner_kind: 'view', folder_id: null })
    expect(notified).toEqual([[brief.task_id]])
    const owner = h.db.prepare('SELECT id, user_id, view_id FROM view_artifact_owners').get() as {
      id: string
      user_id: string | null
      view_id: string
    }
    expect(owner).toEqual({ id: brief.task_id, user_id: null, view_id: 'view-cmd' })
    expect(
      fs.readFileSync(path.join(tmpRoot, 'artifacts', owner.id, `${brief.id}.md`), 'utf8')
    ).toBe('# Daily brief\n\nShipped v0.9.2')
  })

  test('folders: made in the view; a folder of something else is refused', async () => {
    const folder = await call<Ok<{ id: string; owner_kind: string }>>(
      'POST',
      '/api/views/Command center/artifact-folders',
      { json: { name: 'notes' } }
    )
    expect(folder.status, folder.body.error).toBe(200)
    expect(folder.body.data.owner_kind).toBe('view')
    const inFolder = await call<Ok<Artifact>>(
      'POST',
      `/api/views/view-cmd/artifacts?title=todo.md&folderId=${folder.body.data.id.slice(0, 8)}`,
      { bytes: '- [ ] Tag the release' }
    )
    expect(inFolder.body.data.folder_id).toBe(folder.body.data.id)

    h.db
      .prepare("INSERT INTO artifact_folders (id, task_id, name) VALUES ('task-folder', 't', 'x')")
      .run()
    const refused = await call<Ok<Artifact>>(
      'POST',
      '/api/views/view-cmd/artifacts?title=x.md&folderId=task-folder',
      { bytes: 'x' }
    )
    expect(refused.status).toBe(400)
    expect(refused.body.error).toBe('Folder is not in view Command center')
    const listing = await call<Ok<Listing>>('GET', '/api/views/view-cmd/artifacts')
    expect(listing.body.data.artifacts.map((a) => a.title)).toEqual(['daily-brief.md', 'todo.md'])
    expect(listing.body.data.folders).toHaveLength(1)
    const views = await call<Ok<ViewRow[]>>('GET', '/api/views')
    expect(views.body.data.find((v) => v.id === 'view-cmd')?.artifactCount).toBe(2)
  })

  test("a view's artifact is an artifact: read, write, version, rename", async () => {
    const prefix = brief.id.slice(0, 8)
    const read = await call<string>('GET', `/api/artifacts/${prefix}/content`)
    expect(read.body).toBe('# Daily brief\n\nShipped v0.9.2')
    const write = await call<Ok<{ version: { version_num: number } }>>(
      'PUT',
      `/api/artifacts/${prefix}/content`,
      { bytes: '# Daily brief\n\nTuesday' }
    )
    expect(write.status, JSON.stringify(write.body)).toBe(200)
    expect(write.body.data.version.version_num).toBe(2)
    const versions = await call<Ok<unknown[]>>('GET', `/api/artifacts/${prefix}/versions`)
    expect(versions.body.data).toHaveLength(2)
    const meta = await call<Ok<Artifact>>('GET', `/api/artifacts/${prefix}`)
    expect(meta.body.data).toMatchObject({ id: brief.id, owner_kind: 'view' })
    const renamed = await call<Ok<Artifact>>('PATCH', `/api/artifacts/${prefix}`, {
      json: { title: 'brief.md' }
    })
    expect(renamed.body.data.title).toBe('brief.md')
    expect((await call<string>('GET', `/api/artifacts/${prefix}/content`)).body).toBe(
      '# Daily brief\n\nTuesday'
    )
  })

  test('search: within a view with --view; --all-tasks never reaches a view', async () => {
    h.db
      .prepare(
        "INSERT INTO task_artifacts (id, task_id, title) VALUES ('task-art', 't', 'Tuesday notes.md')"
      )
      .run()
    const inView = await call<Ok<{ results: { artifactId: string }[] }>>(
      'GET',
      '/api/artifacts/search?q=Tuesday&viewId=view-cmd'
    )
    expect(inView.status, inView.body.error).toBe(200)
    expect(inView.body.data.results.map((r) => r.artifactId)).toEqual([brief.id])
    const allTasks = await call<Ok<{ results: { artifactId: string }[] }>>(
      'GET',
      '/api/artifacts/search?q=Tuesday&allTasks=1'
    )
    expect(allTasks.body.data.results.map((r) => r.artifactId)).toEqual(['task-art'])
    const both = await call<Ok<unknown>>(
      'GET',
      '/api/artifacts/search?q=x&viewId=view-cmd&allTasks=1'
    )
    expect(both.status).toBe(400)
    const empty = await call<Ok<{ results: unknown[] }>>(
      'GET',
      '/api/artifacts/search?q=Tuesday&viewId=Ops'
    )
    expect(empty.body.data.results).toEqual([])
  })

  test('an unknown view is 404; an ambiguous one 400', async () => {
    const missing = await call<Ok<unknown>>('GET', '/api/views/nope/artifacts')
    expect(missing.status).toBe(404)
    expect(missing.body.error).toBe('View not found: nope')
    const ambiguous = await call<Ok<unknown>>('GET', '/api/views/view-/artifacts')
    expect(ambiguous.status).toBe(400)
    expect(ambiguous.body.error).toMatch(/^Ambiguous view "view-"/)
    const noTitle = await call<Ok<unknown>>('POST', '/api/views/view-cmd/artifacts', { bytes: 'x' })
    expect(noTitle.status).toBe(400)
  })
})

describe('a hub with login: a view is its user’s alone', () => {
  test('another user can neither name the view nor reach its files', async () => {
    setAuthGate(() => true)
    try {
      saveViews([{ id: 'view-daily', name: 'Daily' }], 'alice')
      saveViews([{ id: 'view-daily', name: 'Daily' }], 'bob')
      const made = await call<Ok<Artifact>>('POST', '/api/views/Daily/artifacts?title=alice.md', {
        user: 'alice',
        bytes: 'alice only'
      })
      expect(made.status, made.body.error).toBe(200)
      const prefix = made.body.data.id.slice(0, 8)
      // Alice reaches it by prefix, like any artifact of hers.
      expect(
        (await call<string>('GET', `/api/artifacts/${prefix}/content`, { user: 'alice' })).body
      ).toBe('alice only')
      // Bob's "Daily" is his own view: empty.
      const bobs = await call<Ok<Listing>>('GET', '/api/views/Daily/artifacts', { user: 'bob' })
      expect(bobs.body.data.artifacts).toEqual([])
      expect((await call<Ok<ViewRow[]>>('GET', '/api/views', { user: 'bob' })).body.data).toEqual([
        {
          id: 'view-daily',
          name: 'Daily',
          icon: 'grid',
          projectIds: [],
          scope: null,
          artifactCount: 0
        }
      ])
      // Alice's file is nobody else's: by id or by prefix, read or write.
      for (const [method, url] of [
        ['GET', `/api/artifacts/${made.body.data.id}`],
        ['GET', `/api/artifacts/${prefix}/content`],
        ['GET', `/api/artifacts/${prefix}/versions`],
        ['DELETE', `/api/artifacts/${prefix}`]
      ] as const) {
        const res = await call<Ok<unknown>>(method, url, { user: 'bob' })
        expect(res.status, `${method} ${url}`).toBe(404)
      }
      const write = await call<Ok<unknown>>('PUT', `/api/artifacts/${prefix}/content`, {
        user: 'bob',
        bytes: 'bob was here'
      })
      expect(write.status).toBe(404)
      // Bob's search of his Daily finds nothing of hers.
      const search = await call<Ok<{ results: unknown[] }>>(
        'GET',
        '/api/artifacts/search?q=alice&viewId=Daily',
        { user: 'bob' }
      )
      expect(search.body.data.results).toEqual([])
      // A view the caller does not have is not found, whoever has one by that name.
      saveViews([{ id: 'view-secret', name: 'Secret' }], 'alice')
      expect(
        (await call<Ok<unknown>>('GET', '/api/views/Secret/artifacts', { user: 'bob' })).status
      ).toBe(404)
      expect(
        (await call<string>('GET', `/api/artifacts/${prefix}/content`, { user: 'alice' })).body
      ).toBe('alice only')
    } finally {
      setAuthGate(() => false)
    }
  })
})

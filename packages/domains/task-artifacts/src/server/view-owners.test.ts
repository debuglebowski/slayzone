/**
 * Views own artifacts like tasks do (docs/plans/spaces-and-views.md, phase 2): a view's
 * owner id stands where a task id stands, so the whole artifact store works on a view's
 * files; deleting the view erases them for good.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/task-artifacts/src/server/view-owners.test.ts
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { createTestHarness, type TestHarness } from '../../../../shared/test-utils/ipc-harness'
import { createArtifactStore } from './artifact-store'
import { BlobStore } from './blob-store'
import {
  AmbiguousViewError,
  ensureViewArtifactOwner,
  eraseViewArtifacts,
  findViewArtifactOwner,
  listViewsOf,
  resolveViewRef,
  ViewBeingDeletedError
} from './view-owners'

const open: TestHarness[] = []
afterEach(() => {
  for (const h of open.splice(0)) h.cleanup()
})

async function fixture() {
  const h = await createTestHarness()
  open.push(h)
  const root = h.tmpDir()
  h.db.prepare("INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000')").run()
  h.db.prepare("INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'Task')").run()
  return { h, db: h.slayDb, root, store: createArtifactStore(root) }
}

const saveViews = (h: TestHarness, views: unknown[], userId: string | null = null): void => {
  const value = JSON.stringify({ tabs: [], views })
  if (userId === null)
    h.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('viewState', ?)").run(value)
  else
    h.db
      .prepare(
        "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, 'viewState', ?)"
      )
      .run(userId, value)
}

describe('view owners', () => {
  test('one owner per user and view, made on first use', async () => {
    const { db } = await fixture()
    const a = await ensureViewArtifactOwner(db, null, 'view-daily')
    expect(await ensureViewArtifactOwner(db, null, 'view-daily')).toBe(a)
    const alice = await ensureViewArtifactOwner(db, 'alice', 'view-daily')
    const bob = await ensureViewArtifactOwner(db, 'bob', 'view-daily')
    expect(new Set([a, alice, bob]).size).toBe(3)
    expect((await findViewArtifactOwner(db, 'alice', 'view-daily'))?.id).toBe(alice)
    expect(await findViewArtifactOwner(db, 'carol', 'view-daily')).toBeNull()
    // Concurrent first uses agree on one owner.
    const racing = await Promise.all(
      Array.from({ length: 5 }, () => ensureViewArtifactOwner(db, 'dave', 'view-x'))
    )
    expect(new Set(racing).size).toBe(1)
  })

  test("the store works on a view's artifacts as on a task's", async () => {
    const { h, db, root, store } = await fixture()
    const owner = await ensureViewArtifactOwner(db, null, 'view-daily')
    const folder = await store.createFolder(db, { taskId: owner, name: 'notes' })
    expect(folder).toMatchObject({ task_id: owner, owner_kind: 'view' })
    const brief = await store.createArtifact(db, {
      taskId: owner,
      title: 'daily-brief.md',
      content: '# Daily brief',
      folderId: folder!.id
    })
    expect(brief).toMatchObject({ task_id: owner, owner_kind: 'view', folder_id: folder!.id })
    // Its working copy lives under the owner id, like a task's.
    const file = join(root, 'artifacts', owner, `${brief!.id}.md`)
    expect(readFileSync(file, 'utf8')).toBe('# Daily brief')
    // Edits and versions.
    await store.updateArtifact(db, { id: brief!.id, content: '# Daily brief\n\nShipped' })
    await store.createArtifactVersion(db, { artifactId: brief!.id, name: 'monday' })
    await store.writeArtifactContent(db, {
      artifactId: brief!.id,
      bytes: new TextEncoder().encode('# Tuesday')
    })
    expect(await store.readArtifactContent(db, brief!.id)).toBe('# Tuesday')
    expect((await store.listArtifactVersions(db, { artifactId: brief!.id })).length).toBe(4)
    const blob = await store.uploadArtifactBlob(db, {
      taskId: owner,
      title: 'hub-status.html',
      bytes: new TextEncoder().encode('<h1>Hub status</h1>')
    })
    expect(blob).toMatchObject({ owner_kind: 'view' })
    expect((await store.listArtifactsByTask(db, owner)).map((a) => a.title)).toEqual([
      'daily-brief.md',
      'hub-status.html'
    ])
    expect(await store.listFoldersByTask(db, owner)).toHaveLength(1)

    // A task's file copied into the view (paste from a task) becomes the view's.
    const taskArtifact = await store.createArtifact(db, {
      taskId: 't',
      title: 'plan.md',
      content: 'plan'
    })
    expect(taskArtifact).toMatchObject({ task_id: 't', owner_kind: 'task' })
    const [copy] = await store.copyArtifacts(db, {
      artifactIds: [taskArtifact!.id],
      destTaskId: owner,
      destFolderId: null
    })
    expect(copy).toMatchObject({ task_id: owner, owner_kind: 'view', title: 'plan.md' })
    expect(await store.readArtifactContent(db, copy.id)).toBe('plan')

    // Moving between a task and a view is refused; between two views it works.
    await expect(
      store.moveArtifacts(db, {
        artifactIds: [taskArtifact!.id],
        folderIds: [],
        sourceTaskId: 't',
        destTaskId: owner,
        destFolderId: null
      })
    ).rejects.toThrow(/between views/)
    const other = await ensureViewArtifactOwner(db, null, 'view-other')
    await store.moveArtifacts(db, {
      artifactIds: [copy.id],
      folderIds: [],
      sourceTaskId: owner,
      destTaskId: other,
      destFolderId: null
    })
    expect(await store.getArtifact(db, copy.id)).toMatchObject({
      task_id: other,
      owner_kind: 'view'
    })
    expect(h.db.prepare('SELECT count(*) AS n FROM task_artifacts').get()).toEqual({ n: 4 })
  })

  test('deleting the view erases its artifacts, folders, files and bytes for good', async () => {
    const { h, db, root, store } = await fixture()
    const owner = await ensureViewArtifactOwner(db, null, 'view-daily')
    const folder = await store.createFolder(db, { taskId: owner, name: 'notes' })
    const brief = await store.createArtifact(db, {
      taskId: owner,
      title: 'daily-brief.md',
      content: 'only in the view',
      folderId: folder!.id
    })
    const keep = await store.createArtifact(db, {
      taskId: 't',
      title: 'keep.md',
      content: 'the task keeps this'
    })
    const hash = (
      h.db
        .prepare('SELECT content_hash FROM artifact_versions WHERE artifact_id = ?')
        .get(brief!.id) as { content_hash: string }
    ).content_hash
    const blobs = new BlobStore(root)
    expect(existsSync(blobs.blobPath(hash))).toBe(true)

    expect(await eraseViewArtifacts(db, root, null, 'view-daily')).toEqual({ artifacts: 1 })
    expect(await findViewArtifactOwner(db, null, 'view-daily')).toBeNull()
    expect(await store.getArtifact(db, brief!.id)).toBeNull()
    expect(h.db.prepare('SELECT count(*) AS n FROM artifact_folders').get()).toEqual({ n: 0 })
    expect(existsSync(join(root, 'artifacts', owner))).toBe(false)
    expect(existsSync(blobs.blobPath(hash))).toBe(false)
    // An erased artifact can never come back under its id.
    expect(
      h.db.prepare('SELECT 1 FROM content_erasure_artifacts WHERE artifact_id = ?').get(brief!.id)
    ).toBeDefined()
    // The task's artifact is untouched.
    expect(await store.readArtifactContent(db, keep!.id)).toBe('the task keeps this')
    expect(readdirSync(join(root, 'artifacts'))).toEqual(['t'])

    // A later view with the same id starts empty, with a new owner.
    const again = await ensureViewArtifactOwner(db, null, 'view-daily')
    expect(again).not.toBe(owner)
    expect(await store.listArtifactsByTask(db, again)).toEqual([])
    // Deleting a view that owns nothing is a no-op.
    expect(await eraseViewArtifacts(db, root, null, 'view-none')).toEqual({ artifacts: 0 })
  })

  test('while its artifacts are being deleted, nothing new joins the view', async () => {
    const { h, db, store } = await fixture()
    const owner = await ensureViewArtifactOwner(db, null, 'view-daily')
    h.db.prepare('UPDATE view_artifact_owners SET erasing = 1 WHERE id = ?').run(owner)
    await expect(ensureViewArtifactOwner(db, null, 'view-daily')).rejects.toBeInstanceOf(
      ViewBeingDeletedError
    )
    await expect(
      store.createArtifact(db, { taskId: owner, title: 'late.md', content: 'x' })
    ).rejects.toThrow(/being deleted/)
    await expect(store.createFolder(db, { taskId: owner, name: 'late' })).rejects.toThrow(
      /being deleted/
    )
  })
})

describe('listing and naming views', () => {
  test("the defaults until the user saved views; then theirs, with each view's artifacts", async () => {
    const { h, db, store } = await fixture()
    expect((await listViewsOf(db, null)).map((v) => v.id)).toEqual([
      'view-needs-me',
      'view-overview'
    ])
    saveViews(h, [
      { id: 'view-cmd', name: 'Command center', icon: 'grid', preset: 'blank' },
      { id: 'view-brief', name: 'Daily', icon: 'star', scope: 'p', preset: 'blank' } // saved before multi-project
    ])
    const owner = await ensureViewArtifactOwner(db, null, 'view-brief')
    await store.createArtifact(db, { taskId: owner, title: 'a.md', content: 'a' })
    expect(await listViewsOf(db, null)).toEqual([
      {
        id: 'view-cmd',
        name: 'Command center',
        icon: 'grid',
        projectIds: [],
        artifactOwnerId: null,
        artifactCount: 0
      },
      {
        id: 'view-brief',
        name: 'Daily',
        icon: 'star',
        projectIds: ['p'],
        artifactOwnerId: owner,
        artifactCount: 1
      }
    ])
  })

  test("a user's views are their own", async () => {
    const { h, db } = await fixture()
    saveViews(h, [{ id: 'view-a', name: 'Alice view' }], 'alice')
    saveViews(h, [{ id: 'view-b', name: 'Bob view' }], 'bob')
    await ensureViewArtifactOwner(db, 'bob', 'view-a')
    const alice = await listViewsOf(db, 'alice')
    expect(alice.map((v) => [v.name, v.artifactOwnerId])).toEqual([['Alice view', null]])
    expect((await listViewsOf(db, 'bob')).map((v) => v.name)).toEqual(['Bob view'])
  })

  test('a view by id, name, or a unique prefix of either', () => {
    const views = [
      { id: 'view-1a', name: 'Daily brief' },
      { id: 'view-1b', name: 'Daily ops' },
      { id: 'view-2', name: 'Fleet' }
    ].map((v) => ({
      ...v,
      icon: 'grid' as const,
      projectIds: [],
      artifactOwnerId: null,
      artifactCount: 0
    }))
    expect(resolveViewRef(views, 'view-2')?.name).toBe('Fleet')
    expect(resolveViewRef(views, 'daily OPS')?.id).toBe('view-1b')
    expect(resolveViewRef(views, 'view-1a')?.id).toBe('view-1a')
    expect(resolveViewRef(views, 'fle')?.id).toBe('view-2')
    expect(() => resolveViewRef(views, 'view-1')).toThrow(AmbiguousViewError)
    expect(() => resolveViewRef(views, 'daily')).toThrow(/Daily brief \(view-1a\)/)
    expect(resolveViewRef(views, 'nope')).toBeNull()
    expect(resolveViewRef(views, '  ')).toBeNull()
  })
})

/**
 * Artifact links (`links.ts`, v238): another task's entries shown in a task's artifacts.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/task-artifacts/src/server/links.test.ts
 */
import { afterEach, describe, expect, test } from 'vitest'
import { createTestHarness, type TestHarness } from '../../../../shared/test-utils/ipc-harness'
import { createArtifactStore } from './artifact-store'
import {
  ArtifactLinkRefusedError,
  linkArtifactEntries,
  listArtifactLinkRows,
  listTaskArtifactLinks,
  unlinkArtifactEntries
} from './links'
import { ensureViewArtifactOwner } from './view-owners'

const open: TestHarness[] = []
afterEach(() => {
  for (const h of open.splice(0)) h.cleanup()
})

async function fixture() {
  const h = await createTestHarness()
  open.push(h)
  h.db.prepare("INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000')").run()
  h.db.prepare("INSERT INTO tasks (id, project_id, title) VALUES ('parent', 'p', 'Parent')").run()
  h.db
    .prepare(
      "INSERT INTO tasks (id, project_id, title, parent_id) VALUES ('child', 'p', 'Child', 'parent')"
    )
    .run()
  h.db.prepare("INSERT INTO tasks (id, project_id, title) VALUES ('other', 'p', 'Other')").run()
  const db = h.slayDb
  const store = createArtifactStore(h.tmpDir())
  // The parent's files: spec.md at root, docs/ with a.md and docs/deep/ with b.md.
  const spec = (await store.createArtifact(db, {
    taskId: 'parent',
    title: 'spec.md',
    content: 's'
  }))!
  const docs = (await store.createFolder(db, { taskId: 'parent', name: 'docs' }))!
  const deep = (await store.createFolder(db, {
    taskId: 'parent',
    name: 'deep',
    parentId: docs.id
  }))!
  const a = (await store.createArtifact(db, {
    taskId: 'parent',
    title: 'a.md',
    content: 'a',
    folderId: docs.id
  }))!
  const b = (await store.createArtifact(db, {
    taskId: 'parent',
    title: 'b.md',
    content: 'b',
    folderId: deep.id
  }))!
  const unlinked = (await store.createArtifact(db, {
    taskId: 'parent',
    title: 'private.md',
    content: 'p'
  }))!
  return { h, db, store, spec, docs, deep, a, b, unlinked }
}

describe('artifact links', () => {
  test('a link shows the artifact, a folder link its whole subtree', async () => {
    const { db, store, spec, docs, deep, a, b, unlinked } = await fixture()
    const res = await linkArtifactEntries(db, 'child', {
      artifactIds: [spec.id],
      folderIds: [docs.id]
    })
    expect(res.linked).toBe(2)
    expect(res.links.map((l) => l.source_task_id)).toEqual(['parent', 'parent'])
    expect(res.links[0].source_task_title).toBe('Parent')

    const shown = await listTaskArtifactLinks(db, store, 'child')
    expect(shown.links).toHaveLength(2)
    expect(shown.artifacts.map((x) => x.id).sort()).toEqual([spec.id, a.id, b.id].sort())
    expect(shown.artifacts.map((x) => x.id)).not.toContain(unlinked.id)
    expect(shown.folders.map((f) => f.id).sort()).toEqual([docs.id, deep.id].sort())
    // The entries stay the parent's.
    expect(shown.artifacts.every((x) => x.task_id === 'parent')).toBe(true)
    // Nothing is shown in the parent, nor in an unrelated task.
    expect((await listTaskArtifactLinks(db, store, 'parent')).links).toEqual([])
    expect((await listTaskArtifactLinks(db, store, 'other')).links).toEqual([])
  })

  test('any two tasks may link, either way; relinking is a no-op', async () => {
    const { db, store, spec } = await fixture()
    const childFile = (await store.createArtifact(db, {
      taskId: 'child',
      title: 'result.md',
      content: 'r'
    }))!
    expect((await linkArtifactEntries(db, 'parent', { artifactIds: [childFile.id] })).linked).toBe(
      1
    )
    expect((await linkArtifactEntries(db, 'other', { artifactIds: [spec.id] })).linked).toBe(1)
    const again = await linkArtifactEntries(db, 'other', { artifactIds: [spec.id] })
    expect(again.linked).toBe(0)
    expect(again.links).toHaveLength(1)
    expect(await listArtifactLinkRows(db, 'other')).toHaveLength(1)
  })

  test('refuses unknown entries, a view’s, the task’s own and an unknown task', async () => {
    const { db, store, spec, docs } = await fixture()
    const view = await ensureViewArtifactOwner(db, null, 'view-daily')
    const brief = (await store.createArtifact(db, {
      taskId: view,
      title: 'brief.md',
      content: 'x'
    }))!
    const refused = (p: Promise<unknown>, re: RegExp) =>
      expect(p).rejects.toSatisfy(
        (e: unknown) => e instanceof ArtifactLinkRefusedError && re.test(e.message)
      )
    await refused(linkArtifactEntries(db, 'child', { artifactIds: ['nope'] }), /not found/)
    await refused(linkArtifactEntries(db, 'child', { folderIds: ['nope'] }), /Folder not found/)
    await refused(linkArtifactEntries(db, 'child', { artifactIds: [brief.id] }), /view/)
    await refused(linkArtifactEntries(db, 'parent', { artifactIds: [spec.id] }), /own/)
    await refused(linkArtifactEntries(db, 'parent', { folderIds: [docs.id] }), /own/)
    await refused(linkArtifactEntries(db, 'ghost', { artifactIds: [spec.id] }), /Task not found/)
    await refused(linkArtifactEntries(db, 'child', {}), /Nothing/)
    // A refused entry writes nothing, not even the valid ones beside it.
    await refused(linkArtifactEntries(db, 'child', { artifactIds: [spec.id, 'nope'] }), /not found/)
    expect(await listArtifactLinkRows(db, 'child')).toEqual([])
  })

  test('unlink by link id or by entry; the entry is untouched', async () => {
    const { db, store, spec, docs } = await fixture()
    const { links } = await linkArtifactEntries(db, 'child', {
      artifactIds: [spec.id],
      folderIds: [docs.id]
    })
    const specLink = links.find((l) => l.artifact_id === spec.id)!
    expect((await unlinkArtifactEntries(db, 'child', { linkIds: [specLink.id] })).unlinked).toBe(1)
    // Another task's unlink never touches this task's links.
    expect((await unlinkArtifactEntries(db, 'other', { folderIds: [docs.id] })).unlinked).toBe(0)
    expect((await unlinkArtifactEntries(db, 'child', { folderIds: [docs.id] })).unlinked).toBe(1)
    expect(await listArtifactLinkRows(db, 'child')).toEqual([])
    expect(await store.getArtifact(db, spec.id)).toMatchObject({ task_id: 'parent' })
  })

  test('links go with the entry and with the task that shows it', async () => {
    const { h, db, store, spec, docs } = await fixture()
    await linkArtifactEntries(db, 'child', { artifactIds: [spec.id], folderIds: [docs.id] })
    await linkArtifactEntries(db, 'other', { artifactIds: [spec.id] })
    await store.deleteArtifact(db, spec.id)
    expect((await listArtifactLinkRows(db, 'child')).map((l) => l.folder_id)).toEqual([docs.id])
    expect(await listArtifactLinkRows(db, 'other')).toEqual([])
    h.db.prepare("DELETE FROM tasks WHERE id = 'child'").run()
    const left = h.db.prepare('SELECT COUNT(*) AS n FROM task_artifact_links').get() as {
      n: number
    }
    expect(left.n).toBe(0)
  })

  test('an entry moved into the showing task is its own, not linked', async () => {
    const { db, store, spec } = await fixture()
    await linkArtifactEntries(db, 'child', { artifactIds: [spec.id] })
    await store.moveArtifacts(db, {
      artifactIds: [spec.id],
      folderIds: [],
      sourceTaskId: 'parent',
      destTaskId: 'child',
      destFolderId: null
    })
    const shown = await listTaskArtifactLinks(db, store, 'child')
    expect(shown.links).toEqual([])
    expect(shown.artifacts).toEqual([])
  })
})

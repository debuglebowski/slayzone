/**
 * The project's estimate scale (projects-contracts estimates.ts, v241): a new project
 * starts with T-shirt sizes (SuperSlay's Smart rule reads them; v254 turned them on for
 * every project that had them off); a row without one reads as off. Set and cleared by
 * `updateProject`, unknown scales refused.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/projects/src/server/estimate-scale.test.ts
 */
import crypto from 'node:crypto'
import os from 'node:os'
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createProject, listAllProjects, parseProject, updateProject } from './project-store.js'

const h = await createTestHarness()
const iconsDir = os.tmpdir()

function seed(): string {
  const id = crypto.randomUUID()
  h.db.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run(id, 'P', '#000')
  return id
}

test('a new project starts with T-shirt estimates', async () => {
  const p = await createProject(h.slayDb, { name: 'New', color: '#000000' }, null)
  expect(p.estimate_scale).toBe('tshirt')
})

test('a row without a scale reads as off', async () => {
  const id = seed()
  const p = (await listAllProjects(h.slayDb)).find((x) => x.id === id)
  expect(p?.estimate_scale).toBeNull()
})

test('updateProject sets and clears the scale', async () => {
  const id = seed()
  expect(
    (await updateProject(h.slayDb, { id, estimateScale: 'tshirt' }, iconsDir)).estimate_scale
  ).toBe('tshirt')
  expect(
    (await updateProject(h.slayDb, { id, estimateScale: null }, iconsDir)).estimate_scale
  ).toBeNull()
})

test('an unknown scale is refused, a junk stored one reads as off', async () => {
  const id = seed()
  await expect(
    updateProject(h.slayDb, { id, estimateScale: 'weird' as never }, iconsDir)
  ).rejects.toThrow(/estimate scale/i)
  expect(parseProject({ id, estimate_scale: 'weird' })?.estimate_scale).toBeNull()
})

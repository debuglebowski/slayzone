import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { createComputerChatRuntime } from './computer-runtime'
// Fails the test on a lifecycle model / runtime disagreement.
import '../../../terminal/src/server/runtime/chat-lifecycle-strict-testkit'
const roots: string[] = [],
  runtimes: Array<ReturnType<typeof createComputerChatRuntime>> = []
afterEach(async () => {
  for (const r of runtimes.splice(0)) await r.close()
  for (const p of roots.splice(0)) rmSync(p, { recursive: true, force: true })
})
function runtime() {
  const stateDir = mkdtempSync(join(tmpdir(), 'slz-chat-files-'))
  roots.push(stateDir)
  const r = createComputerChatRuntime({ stateDir, hubScope: 'hub-a', computerId: 'pc' })
  runtimes.push(r)
  r.bootstrap({
    identity: { id: 'storage', taskId: 'task', tabId: 'tab', mode: 'claude-chat', epoch: 1 },
    projectId: null,
    cwd: '/tmp',
    revision: 1,
    providerConfig: {},
    defaultFlags: null,
    env: {}
  })
  return r
}
const bytes = Buffer.from('private attachment')
const attachment = {
  artifactId: 'artifact',
  name: 'notes.txt',
  kind: 'text' as const,
  mediaType: 'text/plain' as const,
  size: bytes.length
}
test('seals local attachment bytes and preserves their hash when referenced later', async () => {
  const r = runtime()
  const ref = r.attachments.put('tab', attachment, bytes)
  expect(ref.contentHash).toBe(createHash('sha256').update(bytes).digest('hex'))
  expect(Buffer.from(await r.attachments.reader.read(ref))).toEqual(bytes)
  expect(await r.local.data.attachments.hasVersion('artifact', ref.contentHash!)).toBe(true)
})
test('caller cannot register a false hash or read another artifact by bare hash', async () => {
  const r = runtime()
  expect(() =>
    r.attachments.put('tab', { ...attachment, contentHash: '0'.repeat(64) }, bytes)
  ).toThrow(/hash/i)
  const ref = r.attachments.put('tab', attachment, bytes)
  await expect(r.attachments.reader.read({ ...ref, artifactId: 'foreign' })).rejects.toThrow(
    /artifact/i
  )
  await expect(
    r.attachments.reader.read({ ...ref, contentHash: '../chat.sqlite' })
  ).rejects.toThrow()
})

test('blob collection keeps shared references and removes bytes after final deletion', () => {
  const r = runtime(),
    first = r.attachments.put('tab', attachment, bytes)
  r.bootstrap({
    identity: {
      id: 'second',
      taskId: 'second-task',
      tabId: 'second-tab',
      mode: 'claude-chat',
      epoch: 1
    },
    projectId: null,
    cwd: '/tmp',
    revision: 1,
    providerConfig: {},
    defaultFlags: null,
    env: {}
  })
  const second = r.attachments.put(
    'second-tab',
    { ...attachment, artifactId: 'second-file' },
    bytes
  )
  r.storage.applyTombstone(
    { id: 'storage', taskId: 'task', tabId: 'tab', mode: 'claude-chat', epoch: 2 },
    true
  )
  expect(r.attachments.collectGarbage()).toEqual({ removed: 0 })
  expect(Buffer.from(r.attachments.readBlob(first.contentHash!))).toEqual(bytes)
  r.storage.applyTombstone(
    { id: 'second', taskId: 'second-task', tabId: 'second-tab', mode: 'claude-chat', epoch: 2 },
    true
  )
  expect(r.attachments.collectGarbage()).toEqual({ removed: 1 })
  expect(() => r.attachments.readBlob(second.contentHash!)).toThrow()
})

// Root can unlink from any directory: the failure below cannot be produced.
test.skipIf(process.getuid?.() === 0)(
  'an agent copy that cannot be removed is recorded and never blocks the rest',
  () => {
    const r = runtime(),
      name = `agent-${'a'.repeat(64)}.zip`,
      copy = (task: string) => join(r.storage.dir, 'agent-files', task, name),
      locked = join(r.storage.dir, 'agent-files', 'a-locked')
    for (const task of ['a-locked', 'b-free']) {
      mkdirSync(join(r.storage.dir, 'agent-files', task), { recursive: true })
      writeFileSync(copy(task), 'stale')
    }
    const stored = r.attachments.put('tab', attachment, bytes)
    r.storage.applyTombstone(
      { id: 'storage', taskId: 'task', tabId: 'tab', mode: 'claude-chat', epoch: 2 },
      true
    )
    chmodSync(locked, 0o500)
    try {
      expect(r.attachments.collectGarbage()).toEqual({ removed: 1 })
      expect(existsSync(copy('b-free'))).toBe(false)
      expect(() => r.attachments.readBlob(stored.contentHash!)).toThrow()
      expect(existsSync(copy('a-locked'))).toBe(true)
      expect(r.storage.listFaults()).toEqual([
        expect.objectContaining({ pass: 'chat-agent-files', item_key: `a-locked/${name}` })
      ])
    } finally {
      chmodSync(locked, 0o700)
    }
  }
)

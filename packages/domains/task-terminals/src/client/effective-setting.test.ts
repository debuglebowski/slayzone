import { expect, test, vi } from 'vitest'
import { primeRead } from '@slayzone/transport/client'
import { readSettingForTask } from './effective-setting'

const clientWith = () => ({
  settings: {
    effective: { query: vi.fn(async () => ({ value: 'hub' })) },
    get: { query: vi.fn(async () => 'legacy') }
  }
})

test("an open's primed answer replaces the read (task.openPage)", async () => {
  const client = clientWith()
  primeRead(client, 'settings.effective', { key: 'k', taskId: 't' }, { value: { value: 'primed' } })
  expect(await readSettingForTask(client, 'k', 't')).toBe('primed')
  expect(client.settings.effective.query).not.toHaveBeenCalled()
  // Once: the next read asks the hub.
  expect(await readSettingForTask(client, 'k', 't')).toBe('hub')
})

test('a hub without settings.effective: the hub value', async () => {
  const client = clientWith()
  client.settings.effective.query.mockRejectedValueOnce(new Error('no procedure'))
  expect(await readSettingForTask(client, 'k', 't')).toBe('legacy')
})

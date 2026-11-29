import { createUpdateChecker, describeRunning, type UpdatesNative } from './app-updates'

function fakeNative(fields: Partial<UpdatesNative> = {}) {
  const calls: string[] = []
  const native: UpdatesNative = {
    isEnabled: true,
    check: async () => {
      calls.push('check')
      return true
    },
    fetch: async () => {
      calls.push('fetch')
    },
    ...fields
  }
  return { native, calls }
}

test('checks at most once per interval, and downloads what it finds', async () => {
  let now = 0
  const { native, calls } = fakeNative()
  const checker = createUpdateChecker(native, { now: () => now, intervalMs: 60_000 })
  await checker.onActive()
  now += 30_000
  await checker.onActive()
  expect(calls).toEqual(['check', 'fetch'])
  now += 31_000
  await checker.onActive()
  expect(calls).toEqual(['check', 'fetch', 'check', 'fetch'])
})

test('nothing new: no download; disabled (dev build): no check; a failure never throws', async () => {
  const none = fakeNative({ check: async () => false })
  await createUpdateChecker(none.native).onActive()
  expect(none.calls).toEqual([])

  const off = fakeNative({ isEnabled: false })
  await createUpdateChecker(off.native).onActive()
  expect(off.calls).toEqual([])

  const broken = fakeNative({
    check: async () => {
      throw new Error('offline')
    }
  })
  await expect(createUpdateChecker(broken.native).onActive()).resolves.toBeUndefined()
})

test('describes what is running', () => {
  expect(describeRunning({ isEnabled: false })).toBe('Development build')
  expect(describeRunning({ isEnabled: true, isEmbeddedLaunch: true })).toBe('Built-in code')
  expect(
    describeRunning({
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '0f2c9a1e-1111-2222-3333-444455556666',
      createdAt: new Date('2026-11-29T10:00:00Z')
    })
  ).toBe('Update 0f2c9a1e · 2026-11-29')
})

import { net } from 'electron'
import { expect, test, vi } from 'vitest'
import { buildUsageOps } from './usage'

test('cached usage retains providers that are logged out', async () => {
  const fetch = vi
    .spyOn(net, 'fetch')
    .mockImplementation(async () => Response.json({ used: 42, reset: '2030-01-01T00:00:00.000Z' }))
  try {
    const usage = buildUsageOps()
    const providers = {
      builtinEnabled: { 'claude-code': false, antigravity: false },
      customRows: [
        {
          id: 'custom',
          label: 'Custom',
          usage_config: JSON.stringify({
            enabled: true,
            url: 'https://usage.example.test',
            singleWindow: true,
            windowMapping: { label: '=Daily', utilization: 'used', resetsAt: 'reset' }
          })
        }
      ]
    }

    const [first, concurrent] = await Promise.all([usage.fetch(providers), usage.fetch(providers)])
    expect(first).toMatchObject([
      { provider: 'codex', error: expect.stringContaining('Not logged in') },
      { provider: 'custom', windows: [{ label: 'Daily', utilization: 42 }] }
    ])
    expect(concurrent).toEqual(first)
    expect(await usage.fetch(providers)).toEqual(first)
    expect(fetch).toHaveBeenCalledOnce()
  } finally {
    fetch.mockRestore()
  }
})

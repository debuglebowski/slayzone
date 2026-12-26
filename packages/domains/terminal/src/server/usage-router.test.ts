/**
 * Which built-in providers' usage is fetched: one whose terminal OR chat agent is on
 * (both run on the same account).
 */
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { setUsageRouterDeps, type UsageHost } from './usage-router-deps.js'
import { fetchConfiguredProviderUsage } from './usage-router.js'

test('a provider counts as on when its terminal or its chat agent is', async () => {
  const h = await createTestHarness()
  const asked: Record<string, boolean>[] = []
  setUsageRouterDeps({
    getHost: (): UsageHost => ({
      usageFetch: async (providers) => {
        asked.push(providers.builtinEnabled)
        return []
      },
      usageTest: async () => ({ ok: true })
    })
  })
  h.db.prepare('DELETE FROM agents').run()
  const insert = h.db.prepare(
    'INSERT INTO agents (id, label, type, initial_command, enabled, is_builtin, "order") VALUES (?, ?, ?, ?, ?, 1, 0)'
  )
  insert.run('claude-code', 'Claude Code', 'claude-code', 'claude', 0)
  insert.run('claude-chat', 'Claude Chat', 'claude-chat', 'claude', 1)
  insert.run('codex', 'Codex', 'codex', 'codex', 0)
  insert.run('codex-chat', 'Codex Chat', 'codex-chat', 'codex', 0)
  insert.run('antigravity', 'Antigravity', 'antigravity', 'agy', 0)
  insert.run('antigravity-chat', 'Antigravity Chat', 'antigravity-chat', 'agy', 1)
  await fetchConfiguredProviderUsage(h.slayDb)
  expect(asked).toEqual([{ antigravity: true, 'claude-code': true, codex: false }])
  h.cleanup()
})

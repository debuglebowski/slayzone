import { expect, test } from 'vitest'
import type { ProviderUsage } from '@slayzone/terminal-contracts'
import { createAgentLimitsReader } from './agent-limits-reader'

const codexAt = (utilization: number): ProviderUsage[] => [
  {
    provider: 'codex',
    label: 'Codex',
    windows: [{ key: '5h', label: '5h', utilization, resetsAt: '2999-01-01T00:00:00Z' }],
    error: null,
    fetchedAt: 0
  }
]

test('fresh usage when it is quick, the last one when it fails', async () => {
  const answers = [Promise.resolve(codexAt(30)), Promise.reject(new Error('offline'))]
  const read = createAgentLimitsReader(() => answers.shift()!)
  expect((await read(null, ['codex'])).codex.used).toBe(30)
  expect((await read(null, ['codex'])).codex.used).toBe(30)
})

test('slow usage does not hold the caller up, and serves the next call', async () => {
  let answer: (usage: ProviderUsage[]) => void = () => undefined
  const slow = new Promise<ProviderUsage[]>((resolve) => {
    answer = resolve
  })
  const never = new Promise<ProviderUsage[]>(() => undefined)
  const answers = [slow, never]
  const read = createAgentLimitsReader(() => answers.shift()!, 5)
  expect(await read(null, ['codex'])).toEqual({})
  answer(codexAt(80))
  await slow
  expect((await read(null, ['codex'])).codex.used).toBe(80)
})

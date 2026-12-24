/**
 * Tests for e2e/shard-pool.mjs — the load-gated pool e2e-parallel.sh runs its fixed
 * shards through: the admission rule, the memory readers, the plan parser, and the
 * pool loop itself (with injected spawn / sampler / clock, so no Playwright runs).
 *
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { expect, test } from 'vitest'
import {
  decideAdmission,
  parsePlan,
  parseProcMeminfo,
  parseVmStat,
  readPoolConfig,
  runPool,
  shardArgs
} from './shard-pool.mjs'

const GB = 1024 ** 3
const base = {
  running: 2,
  cap: 7,
  idleCores: 4,
  availMemBytes: 16 * GB,
  msSinceLastStart: 60_000,
  minIdleCores: 1.5,
  minFreeMemBytes: 1.5 * GB,
  settleMs: 8_000
}

test('admits when there is room', () => {
  expect(decideAdmission(base)).toEqual({ admit: true, reason: 'room' })
})

test('never exceeds the cap, even on an idle box', () => {
  expect(decideAdmission({ ...base, running: 7, idleCores: 8 })).toEqual({
    admit: false,
    reason: 'cap'
  })
})

test('always admits the first shard so a loaded box still makes progress', () => {
  expect(
    decideAdmission({ ...base, running: 0, idleCores: 0, availMemBytes: 0, msSinceLastStart: 0 })
  ).toEqual({ admit: true, reason: 'idle-pool' })
})

test('waits for the last start to settle before reading load again', () => {
  expect(decideAdmission({ ...base, msSinceLastStart: 3_000 })).toEqual({
    admit: false,
    reason: 'settling'
  })
})

test('holds on CPU, then on memory', () => {
  expect(decideAdmission({ ...base, idleCores: 1 })).toEqual({ admit: false, reason: 'cpu' })
  expect(decideAdmission({ ...base, availMemBytes: 1 * GB })).toEqual({
    admit: false,
    reason: 'mem'
  })
})

test('reads MemAvailable from /proc/meminfo', () => {
  const text =
    'MemTotal:       32000000 kB\nMemFree:         8000000 kB\nMemAvailable:   26000000 kB\n'
  expect(parseProcMeminfo(text)).toBe(26000000 * 1024)
  expect(parseProcMeminfo('MemTotal: 1 kB\n')).toBeNull()
})

test('reads reclaimable pages from vm_stat', () => {
  const text = [
    'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
    'Pages free:                               1000.',
    'Pages active:                             9999.',
    'Pages inactive:                           2000.',
    'Pages speculative:                         300.',
    'Pages purgeable:                            40.'
  ].join('\n')
  expect(parseVmStat(text)).toBe((1000 + 2000 + 300 + 40) * 16384)
  expect(parseVmStat('garbage')).toBeNull()
})

test('parses the plan: one shard per non-empty line, named by position', () => {
  expect(parsePlan('a.spec.ts b.spec.ts\n\nc.spec.ts\n')).toEqual([
    { name: 'shard-1', specs: ['a.spec.ts', 'b.spec.ts'] },
    { name: 'shard-3', specs: ['c.spec.ts'] }
  ])
})

test('config: defaults, overrides, and refusal of garbage', () => {
  const d = readPoolConfig({}, 10)
  expect(d.cap).toBe(7)
  expect(d.adaptive).toBe(true)
  expect(d.minIdleCores).toBe(1.5)
  const o = readPoolConfig(
    {
      E2E_PROCESSES: '3',
      E2E_ADAPTIVE: '0',
      E2E_MIN_IDLE_CORES: '2',
      E2E_MIN_FREE_MEM_MB: '512',
      E2E_SETTLE_S: '1'
    },
    10
  )
  expect(o).toMatchObject({
    cap: 3,
    adaptive: false,
    minIdleCores: 2,
    minFreeMemBytes: 512 * 1024 ** 2,
    settleMs: 1000
  })
  expect(() => readPoolConfig({ E2E_PROCESSES: 'x' }, 10)).toThrow(/E2E_PROCESSES/)
  expect(() => readPoolConfig({ E2E_ADAPTIVE: 'yes' }, 10)).toThrow(/E2E_ADAPTIVE/)
})

/** A fake host: a clock, a load sample the test controls, and shards that finish on command. */
function harness({ load = { idleCores: 8, availMemBytes: 32 * GB } } = {}) {
  let now = 0
  const running = new Map()
  const started = []
  const host = {
    load,
    started,
    running,
    finish(name, code = 0) {
      running.get(name)(code)
      running.delete(name)
    },
    deps: {
      now: () => now,
      sleep: async (ms) => {
        now += ms
        await new Promise((r) => setImmediate(r))
      },
      sample: async () => {
        now += 500
        await new Promise((r) => setImmediate(r))
        return host.load
      },
      spawnShard: (shard) => {
        started.push(shard.name)
        return new Promise((resolve) => running.set(shard.name, resolve))
      },
      log: () => undefined
    }
  }
  return host
}

const shards = (n) =>
  Array.from({ length: n }, (_, i) => ({ name: `shard-${i + 1}`, specs: [`s${i}.spec.ts`] }))
const cfg = {
  cap: 3,
  adaptive: true,
  minIdleCores: 1.5,
  minFreeMemBytes: 1.5 * GB,
  settleMs: 1000,
  pollMs: 500
}
const until = async (pred) => {
  for (let i = 0; i < 1000 && !pred(); i++) await new Promise((r) => setImmediate(r))
  expect(pred()).toBe(true)
}

test('pool: starts in plan order up to the cap, refills as shards finish', async () => {
  const h = harness()
  const done = runPool(shards(5), cfg, h.deps)
  await until(() => h.started.length === 3)
  expect(h.started).toEqual(['shard-1', 'shard-2', 'shard-3'])
  h.finish('shard-2')
  await until(() => h.started.length === 4)
  expect(h.started[3]).toBe('shard-4')
  for (const n of ['shard-1', 'shard-3', 'shard-4']) h.finish(n)
  await until(() => h.started.length === 5)
  h.finish('shard-5', 1)
  expect(await done).toEqual({
    failed: ['shard-5'],
    results: { 'shard-1': 0, 'shard-2': 0, 'shard-3': 0, 'shard-4': 0, 'shard-5': 1 }
  })
})

test('pool: a busy host holds new shards; freed CPU lets them in', async () => {
  const h = harness({ load: { idleCores: 0.5, availMemBytes: 32 * GB } })
  const done = runPool(shards(3), cfg, h.deps)
  await until(() => h.started.length === 1)
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r))
  expect(h.started).toEqual(['shard-1'])
  h.load = { idleCores: 6, availMemBytes: 32 * GB }
  await until(() => h.started.length === 3)
  for (const n of ['shard-1', 'shard-2', 'shard-3']) h.finish(n)
  expect((await done).failed).toEqual([])
})

test('pool: E2E_ADAPTIVE=0 ignores load and fills to the cap at once', async () => {
  const h = harness({ load: { idleCores: 0, availMemBytes: 0 } })
  const done = runPool(shards(3), { ...cfg, adaptive: false }, h.deps)
  await until(() => h.started.length === 3)
  for (const n of ['shard-1', 'shard-2', 'shard-3']) h.finish(n)
  expect((await done).failed).toEqual([])
})

test('each shard has an output folder of its own (a starting Playwright empties it)', () => {
  const out = (name) => {
    const args = shardArgs({ name, specs: ['e2e/core/1-a.spec.ts'] })
    return args[args.indexOf('--output') + 1]
  }
  expect(out('shard-1')).toBe('test-results/shard-1')
  expect(out('shard-2')).toBe('test-results/shard-2')
})

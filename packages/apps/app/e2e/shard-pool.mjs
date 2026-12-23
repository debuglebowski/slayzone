#!/usr/bin/env node
// Runs the e2e suite's FIXED shards through a load-gated pool.
//
//   node e2e/shard-pool.mjs <plan-file> <log-dir> [--json-reports]
//
// <plan-file> is `shard-plan.mjs plan` output: one shard per line, its spec paths
// space-separated. Each shard is one `playwright test` process, logged to
// <log-dir>/log-shard-N.txt (+ report-shard-N.json with --json-reports).
//
// WHAT VARIES WITH LOAD AND WHAT DOES NOT
// ---------------------------------------
// Shard CONTENTS are a pure function of the spec set, the recorded weights and
// E2E_SHARDS — never of the load — so which specs share an Electron app (part of
// a failure's identity) is the same on a busy box and an idle one. Only HOW MANY
// shards run at once moves: the next shard starts when the host has CPU and memory
// to spare, never more than E2E_PROCESSES at once. Over-subscribing is what turns
// the suite into rotating starved timeouts (see e2e-parallel.sh's header); this
// pool cannot stop a running shard from starving when load arrives later, it only
// stops ADDING to an already busy box.
//
// Admission, in order (decideAdmission):
//   cap       running == E2E_PROCESSES                          → hold
//   idle-pool nothing running                                   → start (progress
//             is guaranteed: a loaded box runs the suite one shard at a time)
//   settling  < E2E_SETTLE_S since the last start               → hold (Electron
//             boot is a CPU spike the load sample has not seen yet)
//   cpu       idle cores (sampled over E2E_POLL_MS) < E2E_MIN_IDLE_CORES → hold
//   mem       available memory < E2E_MIN_FREE_MEM_MB            → hold
//   room      otherwise                                         → start
// E2E_ADAPTIVE=0 drops every rule but the cap: the fixed-concurrency behaviour.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MB = 1024 ** 2

export function decideAdmission({
  running,
  cap,
  idleCores,
  availMemBytes,
  msSinceLastStart,
  minIdleCores,
  minFreeMemBytes,
  settleMs
}) {
  if (running >= cap) return { admit: false, reason: 'cap' }
  if (running === 0) return { admit: true, reason: 'idle-pool' }
  if (msSinceLastStart < settleMs) return { admit: false, reason: 'settling' }
  if (idleCores < minIdleCores) return { admit: false, reason: 'cpu' }
  if (availMemBytes < minFreeMemBytes) return { admit: false, reason: 'mem' }
  return { admit: true, reason: 'room' }
}

/** Linux: MemAvailable already counts reclaimable cache. */
export function parseProcMeminfo(text) {
  const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(text)
  return m ? Number(m[1]) * 1024 : null
}

/** macOS: os.freemem() is only the free list; inactive/speculative/purgeable pages are reclaimable too. */
export function parseVmStat(text) {
  const page = /page size of (\d+) bytes/.exec(text)
  if (!page) return null
  const pages = (label) =>
    Number(new RegExp(`^Pages ${label}:\\s+(\\d+)\\.`, 'm').exec(text)?.[1] ?? 0)
  return (
    (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) *
    Number(page[1])
  )
}

export function parsePlan(text) {
  return text
    .split('\n')
    .map((line, i) => ({ name: `shard-${i + 1}`, specs: line.trim().split(/\s+/).filter(Boolean) }))
    .filter((s) => s.specs.length > 0)
}

function num(env, key, fallback, { int = false, min = 0 } = {}) {
  const raw = env[key]
  if (raw === undefined || raw === '') return fallback
  const v = Number(raw)
  if (!Number.isFinite(v) || v < min || (int && !Number.isInteger(v))) {
    throw new Error(`${key} must be ${int ? 'an integer' : 'a number'} >= ${min}, got "${raw}"`)
  }
  return v
}

export function readPoolConfig(env, cores) {
  const adaptive = env.E2E_ADAPTIVE ?? '1'
  if (adaptive !== '0' && adaptive !== '1')
    throw new Error(`E2E_ADAPTIVE must be 0 or 1, got "${adaptive}"`)
  const cap = num(env, 'E2E_PROCESSES', 7, { int: true, min: 1 })
  if (cap > 32) throw new Error('E2E_PROCESSES must be an integer between 1 and 32')
  return {
    cap,
    adaptive: adaptive === '1',
    // ~one Playwright + Electron shard's steady CPU, plus headroom for its boot spike.
    minIdleCores: num(env, 'E2E_MIN_IDLE_CORES', Math.max(1.5, cores * 0.15)),
    // An app + hub per shard peaks around 1–1.5 GB.
    minFreeMemBytes: num(env, 'E2E_MIN_FREE_MEM_MB', 1536) * MB,
    settleMs: num(env, 'E2E_SETTLE_S', 8) * 1000,
    pollMs: num(env, 'E2E_POLL_MS', 2000, { int: true, min: 100 })
  }
}

function availableMemory() {
  try {
    if (process.platform === 'linux') {
      const v = parseProcMeminfo(fs.readFileSync('/proc/meminfo', 'utf8'))
      if (v !== null) return v
    }
    if (process.platform === 'darwin') {
      const v = parseVmStat(spawnSync('vm_stat', { encoding: 'utf8' }).stdout ?? '')
      if (v !== null) return v
    }
  } catch {
    // fall through to the portable (pessimistic) reading
  }
  return os.freemem()
}

function cpuTotals() {
  let idle = 0
  let total = 0
  for (const c of os.cpus()) {
    idle += c.times.idle
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq
  }
  return { idle, total }
}

/** Idle cores over `ms`, from the kernel's per-core tick counters (loadavg lags by a minute). */
async function sampleHost(ms) {
  const a = cpuTotals()
  await new Promise((r) => setTimeout(r, ms))
  const b = cpuTotals()
  const dt = b.total - a.total
  const idleFrac = dt > 0 ? (b.idle - a.idle) / dt : 1
  return { idleCores: idleFrac * os.cpus().length, availMemBytes: availableMemory() }
}

/**
 * The pool loop. Every side effect is injected (spawnShard, sample, now, sleep, log) so
 * the scheduling is testable without Playwright or a real host.
 */
export async function runPool(shards, cfg, { spawnShard, sample, now, sleep, log }) {
  const queue = [...shards]
  const results = {}
  const inflight = new Set()
  let lastStart = -Infinity
  let lastHold = null

  const start = (reason, metrics = '') => {
    const shard = queue.shift()
    lastStart = now()
    lastHold = null
    log(
      `start ${shard.name} (${reason}; running ${inflight.size + 1}/${cfg.cap}, queued ${queue.length})${metrics}`
    )
    const p = spawnShard(shard).then((code) => {
      results[shard.name] = code
      inflight.delete(p)
      log(`done  ${shard.name} exit=${code} (running ${inflight.size}, queued ${queue.length})`)
    })
    inflight.add(p)
  }
  const hold = (reason, metrics = '') => {
    if (reason !== lastHold)
      log(
        `hold  (${reason}; running ${inflight.size}/${cfg.cap}, queued ${queue.length})${metrics}`
      )
    lastHold = reason
  }

  while (queue.length > 0 || inflight.size > 0) {
    if (queue.length === 0) {
      await Promise.race(inflight)
      continue
    }
    if (inflight.size >= cfg.cap) {
      hold('cap')
      await Promise.race(inflight)
      continue
    }
    if (!cfg.adaptive) {
      start('fixed')
      continue
    }
    if (inflight.size === 0) {
      start('idle-pool')
      continue
    }
    const sinceStart = now() - lastStart
    if (sinceStart < cfg.settleMs) {
      await Promise.race([sleep(cfg.settleMs - sinceStart), ...inflight])
      continue
    }
    // sample() spans one poll interval, so it also paces this loop while held.
    const load = await sample()
    const d = decideAdmission({
      running: inflight.size,
      cap: cfg.cap,
      idleCores: load.idleCores,
      availMemBytes: load.availMemBytes,
      msSinceLastStart: now() - lastStart,
      minIdleCores: cfg.minIdleCores,
      minFreeMemBytes: cfg.minFreeMemBytes,
      settleMs: cfg.settleMs
    })
    const metrics = ` idle=${load.idleCores.toFixed(1)}c mem=${(load.availMemBytes / 1024 ** 3).toFixed(1)}G`
    if (d.admit) start(d.reason, metrics)
    else hold(d.reason, metrics)
  }

  const failed = shards.map((s) => s.name).filter((n) => results[n] !== 0)
  const ordered = Object.fromEntries(shards.map((s) => [s.name, results[s.name]]))
  return { failed, results: ordered }
}

/**
 * The Playwright arguments of one shard. Its own `--output`: Playwright empties the
 * output folder as it starts, so in a shared one a starting shard deleted the files
 * (`testInfo.outputPath`) of the tests running in the others.
 */
export function shardArgs(shard, { json = false } = {}) {
  return [
    'playwright',
    'test',
    '--config',
    'playwright.config.ts',
    '--output',
    `test-results/${shard.name}`,
    ...(json ? ['--reporter=list,json'] : []),
    ...shard.specs
  ]
}

async function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json-reports')
  const [planFile, logDir] = args.filter((a) => a !== '--json-reports')
  if (!planFile || !logDir) {
    console.error('usage: shard-pool.mjs <plan-file> <log-dir> [--json-reports]')
    process.exit(2)
  }
  let cfg
  try {
    cfg = readPoolConfig(process.env, os.cpus().length)
  } catch (e) {
    console.error(String(e.message))
    process.exit(2)
  }
  const shards = parsePlan(fs.readFileSync(planFile, 'utf8'))
  const poolLog = fs.createWriteStream(path.join(logDir, 'pool.log'), { flags: 'a' })
  const t0 = Date.now()
  const log = (msg) => {
    const line = `[pool +${Math.round((Date.now() - t0) / 1000)}s] ${msg}`
    console.log(line)
    poolLog.write(line + '\n')
  }
  log(
    cfg.adaptive
      ? `${shards.length} shards, cap ${cfg.cap}, gate: idle >= ${cfg.minIdleCores.toFixed(1)} cores, mem >= ${Math.round(cfg.minFreeMemBytes / MB)}MB, settle ${cfg.settleMs / 1000}s`
      : `${shards.length} shards, fixed concurrency ${cfg.cap} (E2E_ADAPTIVE=0)`
  )

  const children = new Set()
  const spawnShard = (shard) =>
    new Promise((resolve) => {
      const out = fs.openSync(path.join(logDir, `log-${shard.name}.txt`), 'w')
      const env = json
        ? {
            ...process.env,
            PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(logDir, `report-${shard.name}.json`)
          }
        : process.env
      const child = spawn('npx', shardArgs(shard, { json }), {
        stdio: ['ignore', out, out],
        env
      })
      children.add(child)
      child.on('close', (code, signal) => {
        children.delete(child)
        fs.closeSync(out)
        resolve(code ?? (signal ? 128 : 1))
      })
      child.on('error', () => resolve(1))
    })

  // Ctrl-C / the CI lock's SIGTERM: take every running shard down with us.
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      for (const c of children) c.kill('SIGTERM')
      process.exit(130)
    })
  }

  const { failed } = await runPool(shards, cfg, {
    spawnShard,
    sample: () => sampleHost(cfg.pollMs),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log
  })
  poolLog.end()
  process.exit(failed.length > 0 ? 1 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()

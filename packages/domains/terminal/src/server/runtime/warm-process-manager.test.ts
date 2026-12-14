/**
 * Tests for WarmProcessManager — the per-project warm gate + adopt-match logic.
 * Run under Electron's node (pty-manager pulls in `electron`); a fake PtyBackend is
 * injected so nothing is spawned anywhere — warm agents run on COMPUTERS, reached
 * through the backend's warm methods.
 */
import { beforeEach, expect, test } from 'vitest'
import { tmpdir, homedir } from 'node:os'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  initWarmProcessManager,
  setProjectTabCounts,
  clearWindowTabCounts,
  claimWarmShell,
  reserveWarmTaskId,
  unadoptedWarmAgent,
  warmAgentsByTaskIdPrefix,
  teardownAllWarm,
  getWarmStatus,
  reapOrphanWarms,
  reconcileWarmPool,
  warmCapacityChanged,
  warmAdoptionSettled,
  __resetForTests,
  createDbWarmPoolDataOps,
  type WarmPoolDataOps
} from './warm-process-manager'
import { createFakeTaskSessionStore } from './fake-task-session-store'
import { setPtyBackend, WarmPoolFullError, type PtyBackend } from './pty-backend'
import { setReinstallHooks, buildBaseEnv } from './pty-manager'

// The old runner reset the manager before every test.
beforeEach(() => {
  __resetForTests()
})

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
// Past the manager's 150ms reconcile debounce + the async spawn tick.
const settle = (): Promise<void> => wait(240)

/**
 * Warm agents live on COMPUTERS now, so the pool is driven through the
 * `PtyBackend` warm methods rather than by spawning a local shell. This fake
 * backend records what the pool asked the computer to do.
 */
interface WarmSpawnCall {
  computerId: string
  warmId: string
  projectId: string
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  postSpawnCommand?: string
}

let spawnCalls: WarmSpawnCall[] = []
let killCalls: Array<{ computerId: string; warmId: string }> = []
let listResult: Array<{ warmId: string; cwd: string; pid: number }> = []
// Pooled-row INSERTs already written when each warmSpawn was sent.
let rowsAtSpawn: number[] = []
let failNextSpawn = false
/** While set, warm spawns wait for it (an agent still booting on the computer). */
let spawnGate: Promise<void> | null = null
/** Projects whose next warm spawn the computer refuses as pool-full. */
let refuseFullFor = new Set<string>()
/** What each computer's last health report says about its warm pool. */
let capacity: Record<string, { size: number | null; used: number } | undefined> = {}

const spawnCount = (): number => spawnCalls.length
const lastSpawn = (): WarmSpawnCall | undefined => spawnCalls[spawnCalls.length - 1]

const fakeBackend = {
  spawn() {
    throw new Error('cold spawn must not run from the warm pool')
  },
  async warmSpawn(computerId: string, spec: Omit<WarmSpawnCall, 'computerId'>) {
    rowsAtSpawn.push(sessionCalls('recordSessionSpawn').length)
    spawnCalls.push({ computerId, ...spec })
    if (spawnGate) await spawnGate
    if (failNextSpawn) {
      failNextSpawn = false
      throw new Error('computer refused the warm spawn')
    }
    if (refuseFullFor.delete(spec.projectId)) {
      throw new WarmPoolFullError('This computer’s warm pool is full')
    }
    return { pid: 4242 }
  },
  async warmKill(computerId: string, warmId: string) {
    killCalls.push({ computerId, warmId })
  },
  async warmList() {
    return listResult
  },
  async adopt() {
    throw new Error('adopt is exercised by adopt-pty.test.ts')
  }
}

let enabled = true
/** False holds new warm spawns (the hub's boot restore); see `spawnsAllowed`. */
let spawnsAllowed = true
// cwd must exist on disk — spawnWarm guards on existsSync(projectRoot).
const PROJECT_ROOT = tmpdir()
// Stub db: the mode lookup returns the claude-code template; `run` captures any
// direct db write. Session writes (recordSessionSpawn / markSessionDead) go through
// the task-owned store — a fake here (terminal cannot import task) — so the
// agent-warm tests assert the pooled session was recorded / marked dead there.
let taskStore = createFakeTaskSessionStore()
const sessionCalls = (method: 'recordSessionSpawn' | 'markSessionDead') =>
  taskStore.calls.filter((c) => c.method === method)
let dbRunCalls: Array<{ sql: string; params: unknown[] }> = []
const db = {
  get: async (sql: string) =>
    /\bFROM agents\b/.test(sql)
      ? { initial_command: 'claude --session-id {id} {flags}', default_flags: '--dangerously' }
      : undefined,
  run: async (sql: string, params: unknown[] = []) => {
    dbRunCalls.push({ sql, params })
    return { changes: 1, lastInsertRowid: 0 }
  }
} as unknown as SlayzoneDb

let computerId: string | null = 'computer-1'
/** The folder the hub knows for the project on each computer; default = PROJECT_ROOT. */
let projectRootFor: (projectId: string, computerId: string) => string | null = () => PROJECT_ROOT

function init(opts: { reserveTtlMs?: number } = {}): void {
  spawnCalls = []
  killCalls = []
  listResult = []
  dbRunCalls = []
  taskStore = createFakeTaskSessionStore()
  rowsAtSpawn = []
  failNextSpawn = false
  refuseFullFor = new Set()
  spawnGate = null
  capacity = {}
  enabled = true
  spawnsAllowed = true
  computerId = 'computer-1'
  projectRootFor = () => PROJECT_ROOT
  setPtyBackend(fakeBackend as unknown as PtyBackend)
  initWarmProcessManager({
    db,
    ops: createDbWarmPoolDataOps(db, taskStore),
    isEnabled: () => enabled,
    getProjectRoot: async (projectId, onComputer) => projectRootFor(projectId, onComputer),
    resolveComputerId: async () => computerId,
    warmCapacity: (onComputer) => capacity[onComputer],
    spawnsAllowed: () => spawnsAllowed,
    ...(opts.reserveTtlMs !== undefined ? { reserveTtlMs: opts.reserveTtlMs } : {})
  })
}

/** Reserve p1's ready agent for a new task, the way task create does. */
async function reserve(
  over: Partial<Parameters<typeof reserveWarmTaskId>[0]> = {}
): Promise<string | null> {
  return reserveWarmTaskId({
    projectId: 'p1',
    mode: 'claude-code',
    flags: '--dangerously',
    ...over
  })
}

/** The task's first `pty:create`, matching the warm agent unless overridden. */
function claim(
  taskId: string,
  over: Partial<Parameters<typeof claimWarmShell>[0]> = {}
): ReturnType<typeof claimWarmShell> {
  return claimWarmShell({
    taskId,
    mode: 'claude-code',
    cwd: PROJECT_ROOT,
    resuming: false,
    computerId: 'computer-1',
    flags: '--dangerously',
    ...over
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// The warm agent runs on the computer: its folder is that computer's folder for
// the project, and whether it exists is for the computer to say — this hub's own
// disk says nothing about a remote machine.
test('warms in the project’s folder on the resolved computer, even one absent from the hub’s disk', async () => {
  init()
  computerId = 'computer-9'
  projectRootFor = (projectId, onComputer) =>
    onComputer === 'computer-9' ? `/srv/only-on-that-computer/${projectId}` : null
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(1)
  expect(lastSpawn()?.cwd).toBe('/srv/only-on-that-computer/p1')
  expect(lastSpawn()?.computerId).toBe('computer-9')
})

test('no folder known on that computer: nothing is warmed', async () => {
  init()
  projectRootFor = () => null
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(0)
})

// The hub holds new warm agents while its boot restore brings back the agents that
// ran at shutdown: on 2026-11-11 the pool booted 7 before any restore was asked for.
test('held: no warm agent boots until the hold is released, then it does', async () => {
  init()
  spawnsAllowed = false
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(0)
  spawnsAllowed = true
  reconcileWarmPool()
  await settle()
  expect(spawnCount()).toBe(1)
  expect(getWarmStatus().p1).toBe('ready')
})

test('held: a warm agent already booted stays', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  spawnsAllowed = false
  setProjectTabCounts(1, { p1: 1, p2: 1 })
  await settle()
  expect(getWarmStatus().p1).toBe('ready')
  expect(getWarmStatus().p2).toBeUndefined()
  expect(killCalls).toEqual([])
})

test('gate 0→1 spawns one warm shell', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(getWarmStatus().p1).toBe('ready')
  expect(spawnCount()).toBe(1)
})

test('warm spawn pre-boots the agent + records a pooled session (B3b)', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  // The provider command is sent as postSpawnCommand for the COMPUTER to exec into
  // the warm shell (agent pre-boot). Built hub-side so the hub stays the sole
  // authority on mode templates + conversation ids.
  const post = lastSpawn()?.postSpawnCommand ?? ''
  expect(post.includes('exec ') && post.includes('claude')).toBeTruthy()
  // Exactly the command a normal spawn sends (`buildExecCommand`), no extra `exec`:
  // bash runs `exec exec claude` as a binary named `exec` → "exec: exec: not found"
  // (zsh tolerates it, which hid this on macOS). GitHub #173.
  expect(post.startsWith("exec 'claude' ")).toBeTruthy()
  expect(post.match(/\bexec\b/g)?.length).toBe(1)
  // A pooled agent_sessions row was recorded on the warm agent's computer.
  const pooledInsert = sessionCalls('recordSessionSpawn')[0]
  expect(!!pooledInsert).toBeTruthy()
  expect(pooledInsert!.computerId).toBe('computer-1')
  expect((pooledInsert!.args as { status: string }).status).toBe('pooled')
})

test('warm agent boots with its own reserved task id — never a session id', async () => {
  // The hook env (and its ctx blob) is only built when the hub has a loopback port.
  const g = globalThis as Record<string, unknown>
  const savedPort = g.__serverPort
  g.__serverPort = 51234
  try {
    init()
    setProjectTabCounts(1, { p1: 1 })
    await settle()
  } finally {
    g.__serverPort = savedPort
  }
  const env = lastSpawn()!.env
  // The agent always knows its task: the id the task will get when it is created.
  expect(UUID.test(env.SLAYZONE_TASK_ID ?? '')).toBe(true)
  expect(env.SLAYZONE_PROJECT_ID).toBe('p1')
  expect('SLAYZONE_SESSION_ID' in env).toBe(false)
  const ctx = JSON.parse(env.SLAYZONE_AGENT_HOOK_CONTEXT ?? '{}')
  expect(ctx.taskId).toBe(env.SLAYZONE_TASK_ID)
  expect('slaySessionId' in ctx).toBe(false)
  // The pool can name the not-yet-adopted agent by that task id.
  const agent = unadoptedWarmAgent(env.SLAYZONE_TASK_ID)
  expect(agent?.projectId).toBe('p1')
  expect(agent?.computerId).toBe('computer-1')
  expect(UUID.test(agent?.sessionId ?? '')).toBe(true)
})

test('a warm agent is found by a prefix of its task id (slay tasks view on a warm id)', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const taskId = lastSpawn()!.env.SLAYZONE_TASK_ID!
  expect(warmAgentsByTaskIdPrefix(taskId.slice(0, 8))).toEqual([
    { taskId, projectId: 'p1', state: 'ready' }
  ])
  expect(warmAgentsByTaskIdPrefix('not-a-warm-id')).toEqual([])
  expect(warmAgentsByTaskIdPrefix('')).toEqual([])
})

test('the pooled row is recorded BEFORE the agent is asked to boot', async () => {
  // Its SessionStart hook confirms the conversation on that row; a hook that beat
  // the INSERT used to lose the confirm.
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(rowsAtSpawn[0]).toBe(1)
})

test('a failed warm spawn marks its pooled row dead and leaves no agent', async () => {
  init()
  failNextSpawn = true
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(getWarmStatus().p1).toBe(undefined as unknown as 'ready')
  expect(unadoptedWarmAgent(lastSpawn()!.env.SLAYZONE_TASK_ID)).toBeNull()
  await wait(10)
  const pooledId = (sessionCalls('recordSessionSpawn')[0]!.args as { id: string }).id
  expect(sessionCalls('markSessionDead').map((c) => c.args)).toContain(pooledId)
})

test('warm spawn fires the notify.sh self-heal (the clobber-bug population)', async () => {
  // A pre-warmed claude-code agent's hooks fire from warm time and it is never
  // healed at adoption (createPty skips preWarmedAgent) — so if the warm path
  // did not self-heal, this exact population (the one the clobber bug made
  // invisible) could run through a stale cross-release-channel notify.sh. Guard it.
  let heals = 0
  setReinstallHooks(async () => {
    heals++
  })
  try {
    init()
    setProjectTabCounts(1, { p1: 1 })
    await settle()
    expect(spawnCount()).toBe(1)
    expect(heals).toBe(1)
  } finally {
    setReinstallHooks(null)
  }
})

test('count 1→2→1 does not respawn', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  setProjectTabCounts(1, { p1: 2 })
  await settle()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(1)
})

test('count →0 kills the warm agent on its computer', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const warmId = lastSpawn()!.warmId
  setProjectTabCounts(1, { p1: 0 })
  await settle()
  expect(getWarmStatus().p1).toBe(undefined as unknown as 'ready')
  // The process is the computer's, so teardown is a request, not a local kill.
  expect(killCalls.some((c) => c.warmId === warmId && c.computerId === 'computer-1')).toBe(true)
})

test('multi-window union keeps warm while any window has the tab', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  setProjectTabCounts(2, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(1)
  // Window 1 closes its tab; window 2 still has it → warm survives.
  setProjectTabCounts(1, {})
  await settle()
  expect(getWarmStatus().p1).toBe('ready')
  // Window 2 also drops → killed.
  clearWindowTabCounts(2)
  await settle()
  expect(getWarmStatus().p1).toBe(undefined as unknown as 'ready')
})

test('disabled flag never spawns', async () => {
  init()
  enabled = false
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(0)
  expect(getWarmStatus().p1).toBe(undefined as unknown as 'ready')
})

test('claim returns the computer handle, not a process (nothing to seed hub-side)', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const warmId = lastSpawn()!.warmId
  const taskId = (await reserve())!
  const c = claim(taskId)
  // The pool no longer owns output. The COMPUTER buffers a warm session in its own
  // RingBuffer and replays it in the pty.warmAdopt reply, which reaches the hub on
  // the session's normal data path — so it passes through `interceptSyncQueries` +
  // `filterBufferData` (attachPtyHandlers wraps remote handles too) exactly like
  // live output.
  //
  // That is what retires this module's old stateful stripper. A pre-warmed claude
  // polls DECXCPR (`ESC[?6n`) every 200ms with nobody answering; the OLD hub-local
  // drain bypassed onData, so those accumulated unfiltered and replayed at adopt —
  // xterm.js then answered them, and a row=1 answer is what Claude Code reads as
  // "screen externally wiped" → `/clear` → new session. Neither half of that
  // survives the move: nothing bypasses onData now, and the seed arrives as ONE
  // contiguous chunk, so there is no torn `ESC[?6` / `n` split across read
  // boundaries for a stateless filter to miss.
  expect(c!.warmId).toBe(warmId)
  expect(c!.computerId).toBe('computer-1')
  expect((c as unknown as { seedBuffer?: string }).seedBuffer).toBe(undefined as unknown as string)
})

test('never warms when no computer resolves (no ownerless billable agent)', async () => {
  init()
  computerId = null
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  // Warming on a machine no task will resolve to would boot an agent nothing can
  // adopt — and a pre-booted agent costs tokens.
  expect(spawnCount()).toBe(0)
  expect(getWarmStatus().p1).toBe(undefined as unknown as 'ready')
})

test('claim refuses a reserved agent on a DIFFERENT computer, and kills it', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const warmId = lastSpawn()!.warmId
  const taskId = (await reserve())!
  // The process lives on ONE machine; a spawn routed elsewhere must cold-spawn.
  expect(claim(taskId, { computerId: 'computer-2' })).toBeNull()
  // Its task id is spent (the task now exists under it), so nothing else can use it.
  expect(killCalls.some((k) => k.warmId === warmId)).toBe(true)
  expect(unadoptedWarmAgent(taskId)).toBeNull()
})

test('reapOrphanWarms kills computer-side warms this hub is not tracking', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const mine = lastSpawn()!.warmId
  // Warm agents are the computer's processes, so they survive a hub/sidecar restart
  // that wiped the pool map — an unclaimed pre-booted agent is billable with no
  // owner. The computer's own list is the authority on what is actually alive.
  listResult = [
    { warmId: mine, cwd: PROJECT_ROOT, pid: 1 },
    { warmId: 'warm:orphan-from-a-previous-boot', cwd: PROJECT_ROOT, pid: 2 }
  ]
  await reapOrphanWarms('computer-1')
  expect(killCalls.length).toBe(1)
  expect(killCalls[0].warmId).toBe('warm:orphan-from-a-previous-boot')
})

test('reserve hands the ready agent to a new task and re-arms the pool', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const bootedAs = lastSpawn()!.env.SLAYZONE_TASK_ID
  const taskId = await reserve()
  // The task is created under the id the agent already carries.
  expect(taskId).toBe(bootedAs)
  // Still findable (its hooks keep arriving until the tab adopts it)…
  expect(unadoptedWarmAgent(taskId!)?.projectId).toBe('p1')
  // …and the project gets a fresh ready agent with a different id.
  await settle()
  expect(spawnCount()).toBe(2)
  expect(getWarmStatus().p1).toBe('ready')
  expect(lastSpawn()!.env.SLAYZONE_TASK_ID === bootedAs).toBe(false)
})

test('adopt matches: the reserved task id + claude-code + project-root cwd + fresh', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const adopted = lastSpawn()!.warmId
  const taskId = (await reserve())!
  expect(claim(taskId)?.warmId).toBe(adopted)
  // Adopted: no longer an unadopted warm agent, and nothing is killed.
  expect(unadoptedWarmAgent(taskId)).toBeNull()
  expect(killCalls.length).toBe(0)
  // Claiming does not re-arm a second time — the reserve already did.
  await settle()
  expect(spawnCount()).toBe(2)
})

test('claim by any other task never takes a reserved agent', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const taskId = (await reserve())!
  expect(claim('some-older-task')).toBeNull()
  expect(unadoptedWarmAgent(taskId)?.projectId).toBe('p1')
  expect(killCalls.length).toBe(0)
})

test('no reservation: a ready agent is never adopted by an existing task', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(claim('existing-task')).toBeNull()
  expect(getWarmStatus().p1).toBe('ready')
})

test('reserve miss: wrong mode / other flags / project on another computer / none ready', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(await reserve({ mode: 'codex' })).toBeNull()
  // A live agent cannot be re-flagged.
  expect(await reserve({ flags: '--other' })).toBeNull()
  computerId = 'computer-2'
  expect(await reserve()).toBeNull()
  computerId = 'computer-1'
  expect(await reserve({ projectId: 'nope' })).toBeNull()
  // Every miss left the ready agent alone.
  expect(getWarmStatus().p1).toBe('ready')
  expect(killCalls.length).toBe(0)
  expect(spawnCount()).toBe(1)
})

test('reserve miss: pre-warm switched off', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  enabled = false
  expect(await reserve()).toBeNull()
})

test('claim mismatch on a reserved agent kills it: resume / cwd / mode / flags', async () => {
  const cases: Array<Partial<Parameters<typeof claimWarmShell>[0]>> = [
    { resuming: true },
    { cwd: homedir() },
    { mode: 'codex' },
    { flags: '--other' }
  ]
  for (const over of cases) {
    __resetForTests()
    init()
    setProjectTabCounts(1, { p1: 1 })
    await settle()
    const warmId = lastSpawn()!.warmId
    const taskId = (await reserve())!
    expect(claim(taskId, over)).toBeNull()
    expect(killCalls.some((k) => k.warmId === warmId)).toBe(true)
    expect(unadoptedWarmAgent(taskId)).toBeNull()
  }
})

test('a reservation nobody adopts is killed after its TTL', async () => {
  init({ reserveTtlMs: 40 })
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const warmId = lastSpawn()!.warmId
  const taskId = (await reserve())!
  await wait(80)
  expect(unadoptedWarmAgent(taskId)).toBeNull()
  expect(killCalls.some((k) => k.warmId === warmId)).toBe(true)
  expect(claim(taskId)).toBeNull()
})

test('switching pre-warm off kills reserved agents too', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const reservedWarmId = lastSpawn()!.warmId
  const taskId = (await reserve())!
  await settle()
  enabled = false
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(killCalls.some((k) => k.warmId === reservedWarmId)).toBe(true)
  expect(unadoptedWarmAgent(taskId)).toBeNull()
})

test('teardown kills reserved agents too', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const reservedWarmId = lastSpawn()!.warmId
  const taskId = (await reserve())!
  teardownAllWarm()
  expect(killCalls.some((k) => k.warmId === reservedWarmId)).toBe(true)
  expect(unadoptedWarmAgent(taskId)).toBeNull()
})

test('reapOrphanWarms leaves a reserved agent alone (it is tracked)', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const reservedWarmId = lastSpawn()!.warmId
  await reserve()
  await settle()
  listResult = [
    { warmId: reservedWarmId, cwd: PROJECT_ROOT, pid: 1 },
    { warmId: lastSpawn()!.warmId, cwd: PROJECT_ROOT, pid: 2 }
  ]
  await reapOrphanWarms('computer-1')
  expect(killCalls.length).toBe(0)
})

test('injected ops seam handles mode lookup + session writes (db untouched)', async () => {
  spawnCalls = []
  killCalls = []
  listResult = []
  dbRunCalls = []
  enabled = true
  computerId = 'computer-1'
  setPtyBackend(fakeBackend as unknown as PtyBackend)
  const modeLookups: string[] = []
  // Initializer typed (not annotated) so TS does not narrow to `null`: the closure assigns it.
  let recorded = null as Parameters<WarmPoolDataOps['recordSessionSpawn']>[0] | null
  const deadIds: string[] = []
  const ops: WarmPoolDataOps = {
    getModeSpawnConfig: async (modeId) => {
      modeLookups.push(modeId)
      return { initial_command: 'claude --session-id {id} {flags}', default_flags: '--dangerously' }
    },
    recordSessionSpawn: async (input) => {
      recorded = input
    },
    markSessionDead: async (_computerId, sessionId) => {
      deadIds.push(sessionId)
    }
  }
  initWarmProcessManager({
    db,
    ops,
    isEnabled: () => enabled,
    getProjectRoot: async () => PROJECT_ROOT,
    resolveComputerId: async () => computerId
  })
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(getWarmStatus().p1).toBe('ready')
  // Mode template came through ops, and the agent was exec'd from it.
  expect(modeLookups.includes('claude-code')).toBeTruthy()
  expect((lastSpawn()?.postSpawnCommand ?? '').includes('claude')).toBeTruthy()
  // Pooled session recorded through ops with the exact spawn payload…
  expect(recorded?.status).toBe('pooled')
  expect(recorded?.mode).toBe('claude-code')
  expect(recorded?.taskId).toBeNull()
  // …and no session write hit the injected db directly (db.run untouched;
  // deps.db itself stays required this wave, e.g. buildMcpEnv still takes it).
  expect(dbRunCalls.length).toBe(0)
  // Teardown → markSessionDead flows through ops with the pooled session id. The
  // warm process is the computer's, so its death is no longer observed through a
  // local onExit; the pool marks the pooled row dead when it releases the handle.
  setProjectTabCounts(1, { p1: 0 })
  await settle()
  await wait(10)
  expect(deadIds.length).toBe(1)
  expect(deadIds[0]).toBe(recorded!.id)
})

// ── Computer warm-pool capacity ────────────────────────────────────────────────
// A computer bounds its warm agents (`agentResources.warmPoolSize`, default 1) and
// refuses one more. The pool used to ask for one per project anyway and retry on
// every tab-count push: ~2,100 refused spawns a day on one remote hub (2026-12-14).

const spawnedProjects = (): string[] => spawnCalls.map((c) => c.projectId)

test('pool size 1: only the most recently focused project is warmed', async () => {
  init()
  capacity['computer-1'] = { size: 1, used: 0 }
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p2')
  await settle()
  expect(spawnedProjects()).toEqual(['p2'])
  expect(getWarmStatus()).toEqual({ p2: 'ready' })
})

test('focus moves to another project: the older agent is killed and the new one warmed', async () => {
  init()
  capacity['computer-1'] = { size: 1, used: 0 }
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p1')
  await settle()
  const p1Warm = lastSpawn()!.warmId
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p2')
  await settle()
  expect(killCalls.map((k) => k.warmId)).toEqual([p1Warm])
  expect(spawnedProjects()).toEqual(['p1', 'p2'])
  expect(getWarmStatus()).toEqual({ p2: 'ready' })
})

test('a project out-ranked while its agent still boots: that agent is killed when it lands', async () => {
  init()
  capacity['computer-1'] = { size: 1, used: 0 }
  let boot!: () => void
  spawnGate = new Promise((resolve) => {
    boot = resolve
  })
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p1')
  await settle()
  const p1Warm = lastSpawn()!.warmId
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p2')
  await settle()
  spawnGate = null
  boot()
  await settle()
  expect(killCalls.filter((k) => k.warmId === p1Warm).length).toBeGreaterThan(0)
  expect(getWarmStatus()).toEqual({ p2: 'ready' })
})

test('a quick focus flip that is undone before the reconcile does not churn', async () => {
  init()
  capacity['computer-1'] = { size: 1, used: 0 }
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p1')
  await settle()
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p2')
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p1')
  await settle()
  expect(killCalls).toEqual([])
  expect(spawnedProjects()).toEqual(['p1'])
})

test('projects never reported focused rank after focused ones, then by first appearance', async () => {
  init()
  capacity['computer-1'] = { size: 1, used: 0 }
  // An older renderer reports no focus at all.
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  setProjectTabCounts(1, { p1: 1, p2: 1 })
  await settle()
  expect(getWarmStatus()).toEqual({ p1: 'ready' })
  setProjectTabCounts(2, { p2: 1 }, 'p2')
  await settle()
  expect(getWarmStatus()).toEqual({ p2: 'ready' })
})

test('no reported pool size (unmanaged or older computer): every project is warmed, as before', async () => {
  init()
  capacity['computer-1'] = { size: null, used: 0 }
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p1')
  await settle()
  expect(spawnedProjects().sort()).toEqual(['p1', 'p2'])
})

test('a pool-full refusal: that computer is asked for nothing more on later pushes', async () => {
  init()
  refuseFullFor.add('p1')
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  expect(spawnCount()).toBe(1)
  setProjectTabCounts(1, { p1: 2 })
  await settle()
  setProjectTabCounts(1, { p1: 2, p2: 1 }, 'p2')
  await settle()
  reconcileWarmPool()
  await settle()
  expect(spawnCount()).toBe(1)
  expect(getWarmStatus()).toEqual({})
})

test('a refusal lifts once the computer reports a changed pool', async () => {
  init()
  refuseFullFor.add('p1')
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  capacity['computer-1'] = { size: 1, used: 0 }
  warmCapacityChanged('computer-1')
  await settle()
  expect(spawnCount()).toBe(2)
  expect(getWarmStatus()).toEqual({ p1: 'ready' })
})

test('a refusal lifts once one of this hub’s agents on that computer is killed', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 }, 'p1')
  await settle()
  refuseFullFor.add('p2')
  setProjectTabCounts(1, { p1: 1, p2: 1 }, 'p1')
  await settle()
  expect(spawnedProjects()).toEqual(['p1', 'p2'])
  // Still blocked: more pushes ask for nothing.
  setProjectTabCounts(1, { p1: 2, p2: 1 }, 'p1')
  await settle()
  expect(spawnCount()).toBe(2)
  // p1's tabs close: its agent is killed, which frees a slot on that computer.
  setProjectTabCounts(1, { p2: 1 }, 'p2')
  await settle()
  await settle()
  expect(spawnedProjects()).toEqual(['p1', 'p2', 'p2'])
  expect(getWarmStatus()).toEqual({ p2: 'ready' })
})

test('other spawn failures are not a full pool: the next push retries', async () => {
  init()
  failNextSpawn = true
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  setProjectTabCounts(1, { p1: 2 })
  await settle()
  expect(spawnCount()).toBe(2)
  expect(getWarmStatus()).toEqual({ p1: 'ready' })
})

test('reserved and adopting agents hold their slot until the adoption settles', async () => {
  init()
  capacity['computer-1'] = { size: 1, used: 0 }
  setProjectTabCounts(1, { p1: 1 }, 'p1')
  await settle()
  const taskId = (await reserve())!
  await settle()
  // The reserved agent still fills the only slot: no re-arm yet.
  expect(spawnCount()).toBe(1)
  expect(claim(taskId)).not.toBeNull()
  await settle()
  // Being adopted (the computer rekeys it): still holds the slot.
  expect(spawnCount()).toBe(1)
  warmAdoptionSettled(taskId)
  await settle()
  expect(spawnCount()).toBe(2)
  expect(getWarmStatus()).toEqual({ p1: 'ready' })
})

test('reapOrphanWarms leaves an agent being adopted alone', async () => {
  init()
  setProjectTabCounts(1, { p1: 1 })
  await settle()
  const adoptingWarmId = lastSpawn()!.warmId
  const taskId = (await reserve())!
  claim(taskId)
  listResult = [{ warmId: adoptingWarmId, cwd: PROJECT_ROOT, pid: 1 }]
  await reapOrphanWarms('computer-1')
  expect(killCalls).toEqual([])
})

// buildBaseEnv is the shared base for EVERY pty spawn (cold createPty + warm
// pool + docker/ssh). It must sanitize the host's env: keep the user env
// (PATH/HOME) but strip SlayZone infra/secret/identity (and unmanifested
// SLAYZONE_*, fail closed). Per-spawn identity is re-added later via mcpEnv.
test('buildBaseEnv sanitizes host env: strips SlayZone infra/secret/identity, keeps user env', () => {
  const saved: Record<string, string | undefined> = {}
  const inject: Record<string, string> = {
    SLAYZONE_HUB_TOKEN: 'host-secret', // secret
    SLAYZONE_HUB_ADDRESS: 'hub.example:8443', // infra
    SLAYZONE_HUB_REQUIRE_LOGIN: '1', // infra
    SLAYZONE_TASK_ID: 'host-task', // identity (mcpEnv re-adds correct)
    SLAYZONE_FUTURE_UNLISTED: 'fail-closed', // unmanifested → fail closed
    SLAYZONE_RELEASE_CHANNEL: 'dev' // global → kept
  }
  for (const [k, v] of Object.entries(inject)) {
    saved[k] = process.env[k]
    process.env[k] = v
  }
  try {
    const env = buildBaseEnv()
    expect('SLAYZONE_HUB_TOKEN' in env).toBe(false)
    expect('SLAYZONE_HUB_ADDRESS' in env).toBe(false)
    expect('SLAYZONE_HUB_REQUIRE_LOGIN' in env).toBe(false)
    expect('SLAYZONE_TASK_ID' in env).toBe(false)
    expect('SLAYZONE_FUTURE_UNLISTED' in env).toBe(false)
    expect(env.SLAYZONE_RELEASE_CHANNEL).toBe('dev')
    // User env + terminal decoration survive.
    expect(typeof env.PATH === 'string' && env.PATH.length > 0).toBe(true)
    expect(env.TERM).toBe('xterm-256color')
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

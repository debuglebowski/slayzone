import { delimiter } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ComputerConfig } from '../config'
import { userInfo } from 'node:os'
import { buildPtySpawnEnv, buildSpawnEnv } from './spawn-env'
import type { HandlerContext } from './types'

function ctxWith(config: Partial<ComputerConfig> = {}): HandlerContext {
  return {
    dialer: { notify: () => true },
    config: {
      hubUrl: 'ws://localhost:0/computers',
      name: 'test',
      allowedRoots: [],
      capabilities: ['proc'],
      ...config
    },
    log: () => {}
  }
}

let savedPath: string | undefined
let savedOverride: string | undefined

beforeEach(() => {
  savedPath = process.env.PATH
  savedOverride = process.env.SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR
})

describe('remote pty environment', () => {
  it.each([
    ['dark', '15;0'],
    ['light', '0;15']
  ])('carries validated %s appearance to shells', (theme, colors) => {
    expect(
      buildPtySpawnEnv(ctxWith(), { TERM_BACKGROUND: theme, COLORFGBG: colors })
    ).toMatchObject({
      TERM_BACKGROUND: theme,
      COLORFGBG: colors,
      COLORTERM: 'truecolor'
    })
  })
  it('does not pass arbitrary appearance environment values through', () => {
    const env = buildPtySpawnEnv(ctxWith(), { TERM_BACKGROUND: 'bad', COLORFGBG: 'bad' })
    expect(env.TERM_BACKGROUND).not.toBe('bad')
    expect(env.COLORFGBG).not.toBe('bad')
  })
  it('keeps computer identity and PATH while accepting task identity', () => {
    process.env.PATH = '/computer/bin:/usr/bin'
    const env = buildPtySpawnEnv(ctxWith(), {
      HOME: '/tmp',
      USER: 'slayzone',
      LOGNAME: 'slayzone',
      SHELL: '/usr/sbin/nologin',
      PATH: '/app/node_modules/.bin:/usr/bin',
      NODE_ENV: 'production',
      SLAYZONE_ROOT: '/data',
      SLAYZONE_TASK_ID: 'task-1',
      SLAYZONE_AGENT_HOOK_CONTEXT: '{"taskId":"task-1"}'
    })
    expect(env).toMatchObject({
      HOME: userInfo().homedir,
      USER: userInfo().username,
      LOGNAME: userInfo().username,
      PATH: '/computer/bin:/usr/bin',
      SLAYZONE_TASK_ID: 'task-1',
      SLAYZONE_AGENT_HOOK_CONTEXT: '{"taskId":"task-1"}'
    })
    expect(env.SHELL).not.toBe('/usr/sbin/nologin')
    expect(env.SLAYZONE_ROOT).not.toBe('/data')
    expect(env.NODE_ENV).not.toBe('production')
  })
})

afterEach(() => {
  process.env.PATH = savedPath
  if (savedOverride === undefined) delete process.env.SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR
  else process.env.SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR = savedOverride
})

describe('buildSpawnEnv — agent hook URL', () => {
  const URL = 'http://127.0.0.1:4242/api/agent-hook'
  const ctx = (): HandlerContext => ({ ...ctxWith(), agentHookUrl: URL })
  // notify.sh (shared, never edited) forwards a hook when it has both a URL and
  // SLAYZONE_AGENT_ID. The URL goes only to an agent whose hooks SlayZone handles.
  it.each(['claude-code', 'codex', 'gemini', 'antigravity', 'opencode'])(
    'points a %s agent’s hooks at this computer',
    (agent) => {
      expect(buildSpawnEnv(ctx(), { SLAYZONE_AGENT_ID: agent }).SLAYZONE_AGENT_HOOK_URL).toBe(URL)
      expect(buildPtySpawnEnv(ctx(), { SLAYZONE_AGENT_ID: agent }).SLAYZONE_AGENT_HOOK_URL).toBe(
        URL
      )
    }
  )
  // A chat agent is still an agent (SLAYZONE_AGENT_ID, for `slay`), but its runtime
  // reads its hooks from its own stream: forwarding them as well would handle each twice.
  it.each(['claude-chat', 'codex-chat'])('gives a %s agent no hook URL', (agent) => {
    const env = buildSpawnEnv(ctx(), { SLAYZONE_AGENT_ID: agent })
    expect(env.SLAYZONE_AGENT_ID).toBe(agent)
    expect(env).not.toHaveProperty(['SLAYZONE_AGENT_HOOK_URL'])
  })
  it('gives a process that is no agent no hook URL, whatever the hub sent', () => {
    expect(buildSpawnEnv(ctx())).not.toHaveProperty(['SLAYZONE_AGENT_HOOK_URL'])
    expect(
      buildSpawnEnv(ctx(), { SLAYZONE_AGENT_HOOK_URL: 'http://hub:1/api/agent-hook' })
    ).not.toHaveProperty(['SLAYZONE_AGENT_HOOK_URL'])
  })
  it('never passes a hub bearer to a spawn on a computer with a hook relay', () => {
    expect(buildSpawnEnv(ctx(), { SLAYZONE_HUB_TOKEN: 't' })).not.toHaveProperty([
      'SLAYZONE_HUB_TOKEN'
    ])
  })
})

describe('buildSpawnEnv — binOverrideDir', () => {
  it('leaves PATH untouched when no override dir is configured', () => {
    process.env.PATH = ['/usr/bin', '/bin'].join(delimiter)
    expect(buildSpawnEnv(ctxWith()).PATH).toBe(process.env.PATH)
  })

  it('puts the override dir first on the inherited PATH', () => {
    process.env.PATH = ['/home/u/.local/bin', '/usr/bin'].join(delimiter)
    const env = buildSpawnEnv(ctxWith({ binOverrideDir: '/opt/fake-bin' }))
    expect(env.PATH).toBe(['/opt/fake-bin', '/home/u/.local/bin', '/usr/bin'].join(delimiter))
  })

  it('also wins over a PATH the hub sent in the overrides', () => {
    process.env.PATH = '/usr/bin'
    const env = buildSpawnEnv(ctxWith({ binOverrideDir: '/opt/fake-bin' }), {
      PATH: ['/hub/bin', '/usr/bin'].join(delimiter)
    })
    expect(env.PATH).toBe(['/opt/fake-bin', '/hub/bin', '/usr/bin'].join(delimiter))
  })

  it('lists the dir once even when PATH already carries it', () => {
    process.env.PATH = ['/usr/bin', '/opt/fake-bin'].join(delimiter)
    const env = buildSpawnEnv(ctxWith({ binOverrideDir: '/opt/fake-bin' }))
    expect(env.PATH).toBe(['/opt/fake-bin', '/usr/bin'].join(delimiter))
  })

  it('never hands the override var itself to the spawned process', () => {
    process.env.SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR = '/opt/fake-bin'
    const env = buildSpawnEnv(ctxWith({ binOverrideDir: '/opt/fake-bin' }))
    expect(env).not.toHaveProperty('SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR')
  })
})

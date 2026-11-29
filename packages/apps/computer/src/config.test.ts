import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  unlinkSync
} from 'node:fs'
import { homedir, hostname, tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOCAL_COMPUTER_NAME } from '@slayzone/platform/slayzone-config'
import { STANDARD_COMPUTER_CAPABILITIES } from '@slayzone/computers/labels'
import {
  type ComputerConfig,
  DEFAULT_CAPABILITIES,
  effectiveHubUrls,
  ENV_VARS,
  hostConfigurationKey,
  ignoredCertPinNotices,
  loadComputerConfig,
  supervisedComputerConfigFile
} from './config'
import { JOIN_TOKEN_PREFIX, type JoinTokenPayload } from '@slayzone/platform/join-token'

/** Encode a token like the hub does. `certFingerprint` is the field an OLDER hub
 *  still put in its tokens (a pin of its own certificate) — today's hub omits it. */
function mintToken(payload: JoinTokenPayload & { certFingerprint?: string }): string {
  return `${JOIN_TOKEN_PREFIX}.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`
}

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'computer-config-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('loadComputerConfig', () => {
  it('builds a config from env with sensible defaults (ADDRESS → wss:// for a non-loopback host)', () => {
    // Env carries authority only; the scheme follows the host (A1): any host that
    // is not loopback composes wss://…/computers.
    const config = loadComputerConfig({
      [ENV_VARS.hubAddress]: 'hub.example:8443',
      [ENV_VARS.joinToken]: 'jt-1'
    })
    expect(config).toEqual({
      hubUrl: 'wss://hub.example:8443/computers',
      followHubVersion: true,
      joinToken: 'jt-1',
      name: hostname(),
      allowedRoots: [],
      capabilities: ['pty', 'git', 'fs', 'proc'],
      // Direct link: listen on loopback only, advertise nothing public (opt-in).
      directListenAddress: '127.0.0.1:0',
      // Standalone: a hub may never edit its folder limits (T-27).
      hubMayEditRoots: false,
      // Standalone: agent memory is managed by default (docs/computer-resources.md).
      agentMemoryManaged: true
    })
  })

  it('ADDRESS composes wss://…/computers for a public host, with no mode needed', () => {
    const config = loadComputerConfig({ [ENV_VARS.hubAddress]: 'hub.example.com' })
    expect(config.hubUrl).toBe('wss://hub.example.com/computers')
  })

  it('reads allowedRoots from the shared config (standalone operator channel)', () => {
    const config = loadComputerConfig(
      { [ENV_VARS.hubAddress]: 'hub.example' },
      { allowedRoots: ['/srv/a', '/srv/b'] }
    )
    expect(config.allowedRoots).toEqual(['/srv/a', '/srv/b'])
    // capabilities always defaults to the full set (env knob removed).
    expect(config.capabilities).toEqual(['pty', 'git', 'fs', 'proc'])
  })

  it('allowedRoots defaults to [homedir()] when SUPERVISED (no env channel)', () => {
    // The supervised local computer self-derives its FS path-jail — the former
    // SLAYZONE_COMPUTER_ALLOWED_ROOTS host-injection channel is gone. shared={}
    // for a supervised computer, so this default holds untouched.
    const config = loadComputerConfig({
      [ENV_VARS.hubAddress]: 'hub.example',
      SLAYZONE_SUPERVISED: '1'
    })
    expect(config.allowedRoots).toEqual([homedir()])
  })

  it('name defaults to the local-computer const when SUPERVISED (dedup pair)', () => {
    // No env name channel anymore: a supervised computer derives the shared const
    // so the hub composition can collapse it to one row.
    const config = loadComputerConfig({
      [ENV_VARS.hubAddress]: 'hub.example',
      SLAYZONE_SUPERVISED: '1'
    })
    expect(config.name).toBe(DEFAULT_LOCAL_COMPUTER_NAME)
  })

  it('name defaults to the hostname when NOT supervised and no config', () => {
    const config = loadComputerConfig({ [ENV_VARS.hubAddress]: 'hub.example' })
    expect(config.name).toBe(hostname())
  })

  it('config.json computerName overrides the hostname default (standalone rename)', () => {
    const config = loadComputerConfig(
      { [ENV_VARS.hubAddress]: 'hub.example' },
      { computerName: 'from-config' }
    )
    expect(config.name).toBe('from-config')
  })

  it('reads hubUrl/name from the shared config', () => {
    // The single <ROOT>/config.json (the former SLAYZONE_COMPUTER_CONFIG path-pointing
    // env var is gone). Creds always derive from the ROOT anchor (`<ROOT>/computers`)
    // — no credentialsDir knob.
    const config = loadComputerConfig(
      {},
      { hubUrl: 'wss://from-config.example/computers', computerName: 'from-config' }
    )
    expect(config.hubUrl).toBe('wss://from-config.example/computers')
    expect(config.name).toBe('from-config')
  })

  it('env ADDRESS wins over the shared config full url', () => {
    const config = loadComputerConfig(
      { [ENV_VARS.hubAddress]: 'from-env.example' },
      { hubUrl: 'wss://from-config.example/computers' }
    )
    // Env authority composes wss://…/computers (non-loopback host) and beats config.json.
    expect(config.hubUrl).toBe('wss://from-env.example/computers')
  })

  it('fails with a readable error when hub address is missing', () => {
    expect(() => loadComputerConfig({})).toThrow(/SLAYZONE_HUB_ADDRESS/)
  })

  it('is self-sufficient from a join token alone (hubUrl extracted)', () => {
    const token = mintToken({ hubUrl: 'wss://hub.example:8443/computers', secret: 's' })
    const config = loadComputerConfig({ [ENV_VARS.joinToken]: token })
    expect(config.hubUrl).toBe('wss://hub.example:8443/computers')
    expect(config.joinToken).toBe(token)
  })

  it('lets an explicit env hub address override the join-token url', () => {
    const token = mintToken({ hubUrl: 'wss://from-token/computers', secret: 's' })
    // A non-loopback env authority composes wss:// (matches the token's TLS).
    const config = loadComputerConfig({
      [ENV_VARS.joinToken]: token,
      [ENV_VARS.hubAddress]: 'override.example'
    })
    expect(config.hubUrl).toBe('wss://override.example/computers')
  })

  it('ignores a malformed join token for fallback (schema still reports missing address)', () => {
    expect(() => loadComputerConfig({ [ENV_VARS.joinToken]: 'not-a-token' })).toThrow(
      /SLAYZONE_HUB_ADDRESS/
    )
  })

  // --- certificate pins from an older release: ignored, never enforced ----------
  // The hub no longer presents a certificate of its own, so a pin could only fail
  // against the front end's. A computer enrolled before the change keeps working and
  // the front end is verified against the trusted CAs; ignoredCertPinNotices says so.
  it('a pinned join token from an OLDER hub still loads, and the pin is dropped', () => {
    const token = mintToken({
      hubUrl: 'wss://old-hub.example/computers',
      certFingerprint: 'c'.repeat(64),
      secret: 's'
    })
    const config = loadComputerConfig({ [ENV_VARS.joinToken]: token })
    expect(config.hubUrl).toBe('wss://old-hub.example/computers')
    expect(config.joinToken).toBe(token)
    expect(config).not.toHaveProperty('pinnedCertSha256')
  })

  it('the interim shape (empty certFingerprint) and a pinned loopback ws:// token load too', () => {
    const interim = mintToken({
      hubUrl: 'wss://hub.example.com/computers',
      certFingerprint: '',
      secret: 's'
    })
    expect(loadComputerConfig({ [ENV_VARS.joinToken]: interim }).hubUrl).toBe(
      'wss://hub.example.com/computers'
    )
    const loopback = mintToken({
      hubUrl: 'ws://127.0.0.1:9000/computers',
      certFingerprint: 'a'.repeat(64),
      secret: 's'
    })
    expect(loadComputerConfig({ [ENV_VARS.joinToken]: loopback }).hubUrl).toBe(
      'ws://127.0.0.1:9000/computers'
    )
  })

  it('ignoredCertPinNotices names a pinned token, whichever channel carried it', () => {
    const pinned = mintToken({
      hubUrl: 'wss://old-hub.example/computers',
      certFingerprint: 'c'.repeat(64),
      secret: 's'
    })
    const clean = mintToken({ hubUrl: 'wss://hub.example/computers', secret: 's' })
    const [fromEnv] = ignoredCertPinNotices({ [ENV_VARS.joinToken]: pinned }, {}, [])
    expect(fromEnv).toMatch(/ignoring the certificate pin in the join token/)
    expect(ignoredCertPinNotices({}, { joinToken: pinned }, [])).toHaveLength(1)
    // Env wins over the file, exactly as in loadComputerConfig: the token actually
    // used is the clean one, so there is nothing to report.
    expect(
      ignoredCertPinNotices({ [ENV_VARS.joinToken]: clean }, { joinToken: pinned }, [])
    ).toEqual([])
    expect(ignoredCertPinNotices({ [ENV_VARS.joinToken]: clean }, {}, [])).toEqual([])
    expect(ignoredCertPinNotices({}, {}, [])).toEqual([])
  })

  it('ignoredCertPinNotices names a pinnedCertSha256 left in computer.config.json', () => {
    const notices = ignoredCertPinNotices({}, {}, ['pinnedCertSha256'])
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/'pinnedCertSha256' in computer.config.json/)
  })

  // --- plaintext ws:// is for this machine only (A1) ----------------------------
  // The env channel cannot PRODUCE ws:// for a non-loopback host (hubUrlFromAddr picks
  // wss://), so the guard only catches a full ws:// url supplied via config.json /
  // a join token — drive it through the shared config.
  it('rejects a plaintext ws:// hub url (from config.json) on a non-loopback host', () => {
    expect(() => loadComputerConfig({}, { hubUrl: 'ws://hub.example/computers' })).toThrow(
      /only allowed for a hub on this machine/
    )
  })

  it('rejects a plaintext ws:// hub url from a join token on a non-loopback host', () => {
    const token = mintToken({ hubUrl: 'ws://10.0.0.5:51100/computers', secret: 's' })
    expect(() => loadComputerConfig({ [ENV_VARS.joinToken]: token })).toThrow(/wss:\/\//)
  })

  it('rejects a plaintext ws:// url in ANY hubUrls entry, not only hubUrl', () => {
    // `hubUrls` wins over `hubUrl` at dial time, so the loopback `hubUrl` here would
    // otherwise let the off-box ws:// entry through.
    expect(() =>
      loadComputerConfig(
        {},
        {
          hubUrl: 'ws://127.0.0.1:9000/computers',
          hubUrls: ['wss://hub.example/computers', 'ws://10.0.0.5:51100/computers']
        }
      )
    ).toThrow(/only allowed for a hub on this machine.*10\.0\.0\.5/)
  })

  it('allows hubUrls mixing wss:// with loopback ws://', () => {
    const config = loadComputerConfig(
      {},
      {
        hubUrl: 'wss://hub.example/computers',
        hubUrls: ['wss://hub.example/computers', 'ws://localhost:9000/computers']
      }
    )
    expect(config.hubUrls).toEqual(['wss://hub.example/computers', 'ws://localhost:9000/computers'])
  })

  it('allows ws:// on loopback hosts (127.0.0.1, localhost, ::1)', () => {
    for (const host of ['127.0.0.1:9000', 'localhost:9000', '[::1]:9000']) {
      const config = loadComputerConfig({}, { hubUrl: `ws://${host}/computers` })
      expect(config.hubUrl).toBe(`ws://${host}/computers`)
    }
  })

  it('a leftover SLAYZONE_MODE changes nothing (the mode is gone)', () => {
    const remote = loadComputerConfig({
      [ENV_VARS.hubAddress]: '127.0.0.1:9000',
      SLAYZONE_MODE: 'remote'
    })
    expect(remote.hubUrl).toBe('ws://127.0.0.1:9000/computers')
    const local = loadComputerConfig({
      [ENV_VARS.hubAddress]: 'hub.example',
      SLAYZONE_MODE: 'local'
    })
    expect(local.hubUrl).toBe('wss://hub.example/computers')
  })

  it('ADDRESS composes wss:// for a non-loopback host (never ws://)', () => {
    const config = loadComputerConfig({ [ENV_VARS.hubAddress]: 'hub.example' })
    expect(config.hubUrl).toBe('wss://hub.example/computers')
  })

  it('still composes ws:// for a loopback host (dev)', () => {
    const config = loadComputerConfig({ [ENV_VARS.hubAddress]: '127.0.0.1:9000' })
    expect(config.hubUrl).toBe('ws://127.0.0.1:9000/computers')
  })

  // --- shared <ROOT>/config.json layering (env > shared > default) ---
  it('reads hubUrl/joinToken/computerName from the shared config as a base', () => {
    const config = loadComputerConfig(
      {},
      {
        hubUrl: 'wss://shared.example/computers',
        joinToken: 'jt-shared',
        computerName: 'shared-computer'
      }
    )
    expect(config.hubUrl).toBe('wss://shared.example/computers')
    expect(config.joinToken).toBe('jt-shared')
    expect(config.name).toBe('shared-computer')
  })

  it('ENV wins over the shared config; unset keys fall through', () => {
    const config = loadComputerConfig(
      { [ENV_VARS.hubAddress]: 'from-env.example' },
      { hubUrl: 'wss://shared.example/computers', computerName: 'shared-computer' }
    )
    // Env authority composes wss://…/computers (non-loopback host) and beats config.json.
    expect(config.hubUrl).toBe('wss://from-env.example/computers')
    expect(config.name).toBe('shared-computer') // shared name survives (no env override)
  })

  it('does not read the developer real config when an explicit env is passed (hermetic)', () => {
    // Passing an `env` object other than process.env ⇒ shared defaults to {} so
    // tests never accidentally pick up ~/.slayzone/config.json.
    expect(() => loadComputerConfig({})).toThrow(/SLAYZONE_HUB_ADDRESS/)
  })

  it('SUPERVISED computer does NOT layer in the shared config (mirrors hub no-op)', () => {
    // The app-spawned local computer inherits SLAYZONE_SUPERVISED=1 via {...process.env}.
    // Drive the DEFAULT `shared` param (real process.env) with SUPERVISED set + a real
    // config.json (via SLAYZONE_ROOT) carrying a hubUrl. The shared file MUST be
    // skipped → the only hubUrl source is missing → schema throws. Without the gate
    // the shared hubUrl would leak in and it would NOT throw.
    const savedHome = process.env.SLAYZONE_ROOT
    const savedSup = process.env.SLAYZONE_SUPERVISED
    const savedAddr = process.env.SLAYZONE_HUB_ADDRESS
    const savedToken = process.env.SLAYZONE_HUB_JOIN_TOKEN
    try {
      delete process.env.SLAYZONE_HUB_ADDRESS
      delete process.env.SLAYZONE_HUB_JOIN_TOKEN
      process.env.SLAYZONE_ROOT = dir
      process.env.SLAYZONE_SUPERVISED = '1'
      writeFileSync(
        join(dir, 'config.json'),
        JSON.stringify({ hubUrl: 'wss://shared.example/computers' })
      )
      // Supervised ⇒ shared skipped ⇒ no hub source anywhere ⇒ throws.
      expect(() => loadComputerConfig()).toThrow(/SLAYZONE_HUB_ADDRESS/)
      // Sanity: with SUPERVISED unset, the SAME shared config IS read (no throw).
      delete process.env.SLAYZONE_SUPERVISED
      expect(loadComputerConfig().hubUrl).toBe('wss://shared.example/computers')
    } finally {
      const restore = (k: string, v: string | undefined): void => {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      restore('SLAYZONE_ROOT', savedHome)
      restore('SLAYZONE_SUPERVISED', savedSup)
      restore('SLAYZONE_HUB_ADDRESS', savedAddr)
      restore('SLAYZONE_HUB_JOIN_TOKEN', savedToken)
    }
  })

  // --- join token: ONE env name, no aliases ---
  // The token is minted BY the hub and embeds the hub's url + cert pin + a secret
  // verified against the hub's `join_tokens` row; `mintJoinToken` binds it to NO
  // computer (computer_id is NULL until redemption). So the value is hub-scoped, and
  // the pre-rename `SLAYZONE_RUNNER_JOIN_TOKEN` described its consumer — the one
  // thing CLAUDE.md rule 2 forbids. It is RETIRED outright, not aliased: it never
  // shipped (published computer betas 0.36.0-beta.2/3 read `SLAYZONE_JOIN_TOKEN`),
  // so no operator env anywhere carries it. Same treatment as the other unshipped
  // renames in this sweep, which were all dropped cold.
  describe('join-token env name', () => {
    it('reads the canonical SLAYZONE_HUB_JOIN_TOKEN', () => {
      const config = loadComputerConfig({
        [ENV_VARS.hubAddress]: 'hub.example',
        [ENV_VARS.joinToken]: 'jt-new'
      })
      expect(config.joinToken).toBe('jt-new')
    })

    it('exposes exactly one join-token env name (no alias in ENV_VARS)', () => {
      expect(Object.values(ENV_VARS).filter((v) => v.includes('JOIN_TOKEN'))).toEqual([
        'SLAYZONE_HUB_JOIN_TOKEN'
      ])
    })

    it('IGNORES the retired SLAYZONE_RUNNER_JOIN_TOKEN', () => {
      // A retired name must not stay a silent input channel. `joinToken` is
      // optional (an enrolled computer reconnects on stored credentials), so the old
      // name simply yields no token — first contact then fails at enrollment, not
      // with a half-honoured config.
      const config = loadComputerConfig({
        [ENV_VARS.hubAddress]: 'hub.example',
        SLAYZONE_RUNNER_JOIN_TOKEN: 'jt-old'
      })
      expect(config.joinToken).toBeUndefined()
    })

    it('IGNORES a retired-name token for the hubUrl fallback too', () => {
      // The decode fallback reads the SAME resolved value, so a token supplied only
      // under the old name cannot smuggle in a hub url either: with no hubAddress
      // there is no hub source left and the schema reports it.
      const token = mintToken({ hubUrl: 'wss://hub.example:8443/computers', secret: 's' })
      expect(() => loadComputerConfig({ SLAYZONE_RUNNER_JOIN_TOKEN: token })).toThrow(
        /SLAYZONE_HUB_ADDRESS/
      )
    })

    it('is self-sufficient from the token alone (hubUrl extracted)', () => {
      const token = mintToken({ hubUrl: 'wss://hub.example:8443/computers', secret: 's' })
      const config = loadComputerConfig({ [ENV_VARS.joinToken]: token })
      expect(config.hubUrl).toBe('wss://hub.example:8443/computers')
      expect(config.joinToken).toBe(token)
    })

    it('names the canonical var in the missing-config error', () => {
      expect(() => loadComputerConfig({})).toThrow(/SLAYZONE_HUB_JOIN_TOKEN/)
    })

    it('env beats a config.json joinToken', () => {
      const fromEnv = loadComputerConfig(
        { [ENV_VARS.hubAddress]: 'hub.example', [ENV_VARS.joinToken]: 'jt-env' },
        { joinToken: 'jt-file' }
      )
      expect(fromEnv.joinToken).toBe('jt-env')
    })
  })
})

// Settings → Computers → Folders on the desktop's own computer saved its roots to
// computer.config.json, which a supervised computer never read: every folder the user
// added was gone after a restart while the UI had said saved. It reads that ONE key
// of its OWN file now — nothing else in it, and never the legacy shared config.json.
describe('supervised computer: the folders it was given survive a restart', () => {
  const withEnv = (vars: Record<string, string | undefined>, fn: () => void): void => {
    const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
    try {
      for (const [k, v] of Object.entries(vars)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      fn()
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  }
  const supervised = (): Record<string, string | undefined> => ({
    SLAYZONE_ROOT: dir,
    SLAYZONE_SUPERVISED: '1',
    SLAYZONE_HUB_ADDRESS: '127.0.0.1:4321',
    SLAYZONE_HUB_JOIN_TOKEN: undefined
  })

  it('applies allowedRoots from its own computer.config.json, and no other key', () => {
    writeFileSync(
      join(dir, 'computer.config.json'),
      JSON.stringify({
        allowedRoots: ['/Users/k', '/Volumes/X/work'],
        hubUrl: 'ws://127.0.0.1:9/computers',
        hubUrls: ['wss://elsewhere.example/computers'],
        joinToken: 'jt-planted',
        computerName: 'planted'
      })
    )
    expect(supervisedComputerConfigFile(join(dir, 'computer.config.json'))).toEqual({
      allowedRoots: ['/Users/k', '/Volumes/X/work']
    })
    withEnv(supervised(), () => {
      const config = loadComputerConfig()
      expect(config.allowedRoots).toEqual(['/Users/k', '/Volumes/X/work'])
      expect(config.hubUrl).toBe('ws://127.0.0.1:4321/computers')
      expect(config.hubUrls).toBeUndefined()
      expect(config.joinToken).toBeUndefined()
      expect(config.name).toBe(DEFAULT_LOCAL_COMPUTER_NAME)
      // Still the desktop's own computer talking to its own loopback hub.
      expect(config.hubMayEditRoots).toBe(true)
    })
  })

  it('manages agent memory only when its own config file opts in', () => {
    withEnv(supervised(), () => {
      expect(loadComputerConfig().agentMemoryManaged).toBe(false)
    })
    for (const agentResources of [{}, { hibernate: false }]) {
      writeFileSync(join(dir, 'computer.config.json'), JSON.stringify({ agentResources }))
      withEnv(supervised(), () => {
        expect(loadComputerConfig().agentMemoryManaged).toBe(true)
      })
    }
    // A standalone computer manages memory by default.
    expect(loadComputerConfig({ [ENV_VARS.hubAddress]: 'hub.example' }).agentMemoryManaged).toBe(
      true
    )
  })

  it('keeps [homedir()] with no usable list, and never reads the legacy shared config.json', () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ allowedRoots: ['/legacy'] }))
    withEnv(supervised(), () => {
      expect(loadComputerConfig().allowedRoots).toEqual([homedir()])
    })
    for (const body of [
      'not json',
      JSON.stringify({ allowedRoots: [] }),
      JSON.stringify({ allowedRoots: 'not-a-list' }),
      JSON.stringify({ allowedRoots: ['relative/dir', 7, ''] })
    ]) {
      writeFileSync(join(dir, 'computer.config.json'), body)
      expect(supervisedComputerConfigFile(join(dir, 'computer.config.json'))).toEqual({})
      withEnv(supervised(), () => {
        expect(loadComputerConfig().allowedRoots).toEqual([homedir()])
      })
    }
  })
})

describe('loadComputerConfig — binOverrideDir', () => {
  it('reads SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR into binOverrideDir', () => {
    const config = loadComputerConfig({
      [ENV_VARS.hubAddress]: 'hub.example',
      [ENV_VARS.binOverrideDir]: '/opt/fake-bin'
    })
    expect(ENV_VARS.binOverrideDir).toBe('SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR')
    expect(config.binOverrideDir).toBe('/opt/fake-bin')
  })

  it('is absent when the var is unset', () => {
    const config = loadComputerConfig({ [ENV_VARS.hubAddress]: 'hub.example' })
    expect(config).not.toHaveProperty('binOverrideDir')
  })

  it('refuses a relative dir (it would resolve against each spawn cwd)', () => {
    expect(() =>
      loadComputerConfig({
        [ENV_VARS.hubAddress]: 'hub.example',
        [ENV_VARS.binOverrideDir]: 'fake-bin'
      })
    ).toThrow(/binOverrideDir/)
  })
})

describe('effectiveHubUrls', () => {
  it('is the single hubUrl when no list is configured', () => {
    const config = loadComputerConfig(
      { SLAYZONE_HUB_ADDRESS: '127.0.0.1:8788', SLAYZONE_HUB_JOIN_TOKEN: 't' },
      {}
    )
    expect(effectiveHubUrls(config)).toEqual([config.hubUrl])
  })

  it('uses the list when set, de-duplicated', () => {
    const config = loadComputerConfig(
      { SLAYZONE_HUB_ADDRESS: '127.0.0.1:8788', SLAYZONE_HUB_JOIN_TOKEN: 't' },
      { hubUrls: ['wss://a/computers', 'wss://b/computers', 'wss://a/computers'] }
    )
    // Two dialers for one hub would race over a single credential entry.
    expect(effectiveHubUrls(config)).toEqual(['wss://a/computers', 'wss://b/computers'])
  })
})

it('reloads current local policy over cached supervisor config', async () => {
  const { loadBootComputerConfig } = await import('./config')
  const config = loadBootComputerConfig(
    {
      hubUrl: 'ws://localhost:123/computers',
      name: 'cached',
      followHubVersion: true,
      allowedRoots: ['/old']
    },
    {},
    {
      hubUrl: 'ws://localhost:123/computers',
      followHubVersion: false,
      allowedRoots: ['/new'],
      computerName: 'edited'
    }
  )
  expect(config.followHubVersion).toBe(false)
  expect(config.allowedRoots).toEqual(['/new'])
  expect(config.name).toBe('edited')
  expect(
    loadBootComputerConfig(
      { followHubVersion: false, hubUrl: config.hubUrl },
      { SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION: '1', SLAYZONE_HUB_ADDRESS: 'localhost:123' },
      {}
    ).followHubVersion
  ).toBe(true)
})

it('removed device policy keys reset to defaults instead of cached values', async () => {
  const { loadBootComputerConfig } = await import('./config')
  const hubUrl = 'ws://localhost:123/computers'
  const config = loadBootComputerConfig(
    {
      hubUrl,
      allowedRoots: ['/old-wide-root'],
      followHubVersion: false,
      hubUrls: ['ws://localhost:456/computers']
    },
    {},
    { hubUrl }
  )
  expect(config.allowedRoots).toEqual([])
  expect(config.followHubVersion).toBe(true)
  expect(config.hubUrls).toBeUndefined()
})

it('retains only explicit unsaved prompts while their authoritative file is unchanged', async () => {
  const { readComputerConfigSnapshot } = await import('@slayzone/platform/slayzone-config')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { loadBootComputerConfig } = await import('./config')
  const root = mkdtempSync(join(tmpdir(), 'boot-provenance-')),
    path = join(root, 'computer.config.json')
  try {
    const env = { SLAYZONE_HUB_ADDRESS: 'localhost:123' }
    const initial = readComputerConfigSnapshot(path)
    const seed = {
      fileFingerprint: initial.fingerprint,
      launchOverrides: { allowedRoots: ['/explicit-unsaved'] }
    }
    expect(
      loadBootComputerConfig(seed, env, initial.config, initial.fingerprint).allowedRoots
    ).toEqual(['/explicit-unsaved'])
    writeFileSync(path, JSON.stringify({ allowedRoots: ['/narrowed'] }))
    const narrowed = readComputerConfigSnapshot(path)
    expect(
      loadBootComputerConfig(seed, env, narrowed.config, narrowed.fingerprint).allowedRoots
    ).toEqual(['/narrowed'])
    writeFileSync(path, '{}')
    const removed = readComputerConfigSnapshot(path)
    expect(
      loadBootComputerConfig(seed, env, removed.config, removed.fingerprint).allowedRoots
    ).toEqual([])
    writeFileSync(path, 'invalid json')
    expect(() => readComputerConfigSnapshot(path)).toThrow('invalid computer configuration')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('preserves legacy-only boot policy, but never revives it after current config adoption', async () => {
  const { readComputerConfigSnapshot } = await import('@slayzone/platform/slayzone-config')
  const { loadBootComputerConfig } = await import('./config')
  const path = join(dir, 'computer.config.json')
  const hubUrl = 'ws://localhost:123/computers'
  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({
      hubUrl,
      allowedRoots: ['/old-wide'],
      autoUpgrade: false,
      hubUrls: ['ws://localhost:456/computers']
    })
  )
  vi.stubEnv('SLAYZONE_ROOT', dir)
  try {
    const legacy = readComputerConfigSnapshot(path)
    expect(loadBootComputerConfig({}, {}).allowedRoots).toEqual(['/old-wide'])
    writeFileSync(path, JSON.stringify({ hubUrl, allowedRoots: ['/narrow'] }))
    const adopted = readComputerConfigSnapshot(path)
    unlinkSync(path)
    expect(readComputerConfigSnapshot(path).config).toEqual({})
    const restarted = loadBootComputerConfig({}, { SLAYZONE_HUB_ADDRESS: 'localhost:123' })
    expect(restarted.allowedRoots).toEqual([])
    expect(restarted.followHubVersion).toBe(true)
    expect(restarted.hubUrls).toBeUndefined()
    expect(legacy.source).toBe('legacy')
    expect(adopted.source).toBe('current')
  } finally {
    vi.unstubAllEnvs()
  }
})

it('does not revive an unsaved launch override after current config adoption and deletion', async () => {
  const { readComputerConfigSnapshot } = await import('@slayzone/platform/slayzone-config')
  const { loadBootComputerConfig } = await import('./config')
  const path = join(dir, 'computer.config.json')
  const initial = readComputerConfigSnapshot(path)
  const seed = {
    fileFingerprint: initial.fingerprint,
    launchOverrides: { allowedRoots: ['/unsaved-wide'] }
  }
  vi.stubEnv('SLAYZONE_ROOT', dir)
  try {
    writeFileSync(path, JSON.stringify({ allowedRoots: ['/narrow'] }))
    readComputerConfigSnapshot(path)
    unlinkSync(path)
    expect(
      loadBootComputerConfig(seed, { SLAYZONE_HUB_ADDRESS: 'localhost:123' }).allowedRoots
    ).toEqual([])
  } finally {
    vi.unstubAllEnvs()
  }
})

describe('direct-link listener address (docs/direct-link.md)', () => {
  const base = { [ENV_VARS.hubAddress]: 'hub.example' }

  it('defaults to an ephemeral loopback port and no public address', () => {
    const config = loadComputerConfig(base)
    expect(config.directListenAddress).toBe('127.0.0.1:0')
    expect(config.directPublicAddress).toBeUndefined()
  })

  it('takes both from env (authority only), env over the config file', () => {
    const config = loadComputerConfig(
      {
        ...base,
        [ENV_VARS.directListenAddress]: '0.0.0.0:7443',
        [ENV_VARS.directPublicAddress]: 'box.example.com'
      },
      { directListenAddress: '127.0.0.1:1', directPublicAddress: 'other.example' }
    )
    expect(ENV_VARS.directListenAddress).toBe('SLAYZONE_COMPUTER_LISTEN_ADDRESS')
    expect(ENV_VARS.directPublicAddress).toBe('SLAYZONE_COMPUTER_PUBLIC_ADDRESS')
    expect(config.directListenAddress).toBe('0.0.0.0:7443')
    expect(config.directPublicAddress).toBe('box.example.com')
  })

  it('reads both from computer.config.json', () => {
    const config = loadComputerConfig(base, {
      directListenAddress: '[::1]:9000',
      directPublicAddress: 'box.example:8443'
    })
    expect(config.directListenAddress).toBe('[::1]:9000')
    expect(config.directPublicAddress).toBe('box.example:8443')
  })

  it.each(['ws://box:1', 'https://box', 'box:1/path', 'user@box:1', ''])(
    'refuses %j — an authority, never a URL',
    (bad) => {
      expect(() => loadComputerConfig({ ...base, [ENV_VARS.directPublicAddress]: bad })).toThrow(
        /directPublicAddress/
      )
      expect(() => loadComputerConfig({ ...base, [ENV_VARS.directListenAddress]: bad })).toThrow(
        /directListenAddress/
      )
    }
  )
})

describe('DEFAULT_CAPABILITIES', () => {
  // The hub UI hides the capability list when it is the standard set, so a default
  // computer must report exactly that set or every row would show a spurious diff.
  it('is the standard set the hub UI treats as unremarkable', () => {
    expect([...DEFAULT_CAPABILITIES]).toEqual([...STANDARD_COMPUTER_CAPABILITIES])
  })
})

describe('hostConfigurationKey', () => {
  const config = {
    hubUrl: 'wss://hub.example',
    name: 'box',
    capabilities: ['shell'],
    allowedRoots: ['/work']
  } as unknown as ComputerConfig

  it('is unchanged by an unset agentResources, so upgraded hosts are not seen as reconfigured', () => {
    // The key every host computed before `agentResources` existed (v0.42.0).
    const before = createHash('sha256')
      .update(
        JSON.stringify({
          hubs: effectiveHubUrls(config),
          name: config.name,
          capabilities: config.capabilities,
          binOverrideDir: null
        })
      )
      .digest('hex')
    expect(hostConfigurationKey(config)).toBe(before)
  })

  it('changes when agentResources is set', () => {
    const tuned = { ...config, agentResources: { hibernate: false } } as unknown as ComputerConfig
    expect(hostConfigurationKey(tuned)).not.toBe(hostConfigurationKey(config))
  })
})

/**
 * Where this machine's CCS account profiles keep Claude Code's state: each
 * profile's `instance_path`, the `CLAUDE_CONFIG_DIR` `ccs <profile>` runs Claude
 * with. A CCS chat's transcripts live there, not in `~/.claude`, so every reader
 * that finds a transcript by session id looks in these folders too
 * (`claude-transcripts.ts`).
 *
 * The folders come from `ccs auth list --json` (CCS's only JSON listing — CCS
 * resolves its own home, scoped configs and instance layout), never from reading
 * CCS's files. Only `name` and `instance_path` are read; nothing is stored.
 *
 * Off until a process turns it on ({@link enableCcsInstanceLookup}): the computer
 * does, at boot. Elsewhere (tests, tools) the list is empty, so nothing runs `ccs`.
 *
 * @module terminal/server/ccs-instances
 */

import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { CCS_PROFILE_NAME } from '@slayzone/terminal-contracts'

export interface CcsInstance {
  profile: string
  /** Absolute `CLAUDE_CONFIG_DIR` of the profile. */
  dir: string
}

/** How long one listing is reused. Profiles change rarely; a new one shows within this. */
const TTL_MS = 30_000
const TIMEOUT_MS = 10_000

/** The profiles' folders in `ccs auth list --json` output. Bad entries are skipped. */
export function parseCcsInstances(stdout: string): CcsInstance[] {
  const start = stdout.indexOf('{')
  if (start < 0) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout.slice(start))
  } catch {
    return []
  }
  const profiles = (parsed as { profiles?: unknown } | null)?.profiles
  if (!Array.isArray(profiles)) return []
  const out: CcsInstance[] = []
  for (const p of profiles) {
    const { name, instance_path: dir } = (p ?? {}) as { name?: unknown; instance_path?: unknown }
    if (typeof name !== 'string' || !CCS_PROFILE_NAME.test(name)) continue
    if (typeof dir !== 'string' || !isAbsolute(dir)) continue
    if (out.some((i) => i.profile === name)) continue
    out.push({ profile: name, dir })
  }
  return out
}

export type CcsInstanceSource = () => Promise<CcsInstance[]>

/** Run `ccs auth list --json` (argv, no shell). No `ccs`, a failure or a timeout = none. */
export const execCcsInstanceSource: CcsInstanceSource = () =>
  new Promise((resolve) => {
    execFile(
      'ccs',
      ['auth', 'list', '--json'],
      { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true },
      (err, stdout) => resolve(err ? [] : parseCcsInstances(String(stdout)))
    )
  })

let source: CcsInstanceSource | null = null
let cached: { at: number; value: CcsInstance[] } | null = null
let inFlight: Promise<CcsInstance[]> | null = null

/** Turn the lookup on (`execCcsInstanceSource`), or swap the source (tests); null = off. */
export function enableCcsInstanceLookup(next: CcsInstanceSource | null): void {
  source = next
  cached = null
  inFlight = null
}

/** This machine's CCS account profiles and their folders (empty = none, or lookup off). */
export async function ccsInstances(now: () => number = Date.now): Promise<CcsInstance[]> {
  const src = source
  if (!src) return []
  if (cached && now() - cached.at < TTL_MS) return cached.value
  if (!inFlight) {
    inFlight = src()
      .catch(() => [])
      .then((value) => {
        if (source === src) cached = { at: now(), value }
        return value
      })
      .finally(() => {
        inFlight = null
      })
  }
  return inFlight
}

/** The folder of one profile here, or null (no such profile, or lookup off). */
export async function ccsInstanceDir(profile: string): Promise<string | null> {
  return (await ccsInstances()).find((i) => i.profile === profile)?.dir ?? null
}

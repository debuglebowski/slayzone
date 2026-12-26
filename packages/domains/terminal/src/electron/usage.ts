import type { IpcMain } from 'electron'
import { net } from 'electron'
import { execFile, spawn } from 'child_process'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { homedir } from 'os'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import type { ProviderUsage, UsageWindow, UsageProviderConfig } from '@slayzone/terminal-contracts'
import { whichBinary } from '../server/shell-env'

const TIMEOUT_MS = 10_000
const MIN_BACKOFF_MS = 30_000 // minimum backoff on 429 (even if retry-after says 0)
const FALLBACK_CLAUDE_VERSION = '2.1.0'

let cachedClaudeVersion: string | null = null

function getClaudeVersion(): Promise<string> {
  if (cachedClaudeVersion) return Promise.resolve(cachedClaudeVersion)
  return new Promise((resolve) => {
    execFile('claude', ['--version'], { timeout: 5_000 }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve(FALLBACK_CLAUDE_VERSION)
      // Output may be "claude-code/1.0.33" or "1.0.33" — extract version
      const match = stdout.trim().match(/(\d+\.\d+\.\d+)/)
      cachedClaudeVersion = match?.[1] ?? FALLBACK_CLAUDE_VERSION
      resolve(cachedClaudeVersion)
    })
  })
}

// ── Provider metadata ────────────────────────────────────────────────

interface ProviderMeta {
  id: string
  label: string
  cli: string
  vendor: string
}
const CLAUDE: ProviderMeta = { id: 'claude', label: 'Claude', cli: 'claude', vendor: 'Anthropic' }
const CODEX: ProviderMeta = { id: 'codex', label: 'Codex', cli: 'codex', vendor: 'OpenAI' }
const ANTIGRAVITY: ProviderMeta = {
  id: 'antigravity',
  label: 'Antigravity',
  cli: 'agy',
  vendor: 'Google'
}

// ── Error helpers ────────────────────────────────────────────────────

function usageError(p: ProviderMeta, error: string): ProviderUsage {
  return { provider: p.id, label: p.label, windows: [], error, fetchedAt: Date.now() }
}

class RateLimitError extends Error {
  retryAfterMs: number
  constructor(retryAfterMs: number) {
    super('Rate limited')
    this.retryAfterMs = retryAfterMs
  }
}

function parseRetryAfter(res: Response): number {
  const header = res.headers.get('retry-after')
  if (!header) return 60_000 // default 60s backoff
  const secs = Number(header)
  if (!Number.isNaN(secs)) return secs * 1000
  // HTTP-date format
  const date = Date.parse(header)
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now())
  return 60_000
}

function httpError(status: number, p: ProviderMeta): string {
  if (status === 401) return `Token expired — re-authenticate with \`${p.cli}\``
  if (status === 403) return `Access denied — check your ${p.label} plan`
  if (status >= 500) return `${p.vendor} API error (${status})`
  return `HTTP ${status}`
}

function friendlyError(e: unknown): string {
  if (!(e instanceof Error)) return 'Unknown error'
  const msg = e.message
  if (e.name === 'TimeoutError') return 'Request timed out'
  if (msg.includes('ENOTFOUND') || msg.includes('ECONNREFUSED') || msg.includes('ERR_NETWORK'))
    return 'Network error — check your connection'
  if (msg.includes('ETIMEDOUT') || msg.includes('UND_ERR_CONNECT_TIMEOUT'))
    return 'Request timed out'
  if (msg.includes('CERT') || msg.includes('SSL'))
    return 'SSL error — VPN or proxy may be interfering'
  if (
    msg.includes('ERR_FAILED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ERR_NETWORK_CHANGED') ||
    msg.includes('ERR_HTTP2')
  )
    return 'Network request failed — refresh to retry'
  return msg
}

function isTransientNetError(e: unknown): boolean {
  if (!(e instanceof Error)) return false
  const msg = e.message
  return (
    msg.includes('ERR_FAILED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ERR_NETWORK_CHANGED') ||
    msg.includes('ERR_HTTP2') ||
    msg.includes('UND_ERR_SOCKET')
  )
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof RateLimitError) throw e
    if (!isTransientNetError(e)) throw e
    await new Promise((r) => setTimeout(r, 500))
    return fn()
  }
}

// ── Dot-path extraction ─────────────────────────────────────────────

// Walks parsed JSON, so every hop is untyped: the cast is what lets us index
// the current node, and `?.` keeps a missing hop from throwing.
function getByPath(obj: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], obj)
}

// ── Claude (Anthropic OAuth API) ─────────────────────────────────────

function getKeychainValue(service: string): Promise<string | null> {
  return new Promise((resolve) => {
    const proc = spawn('security', ['find-generic-password', '-s', service, '-w'])

    let out = ''
    proc.stdout?.on('data', (d) => {
      out += d.toString()
    })
    proc.on('close', (code) => {
      if (code !== 0 || !out.trim()) return resolve(null)
      resolve(out.trim())
    })
    proc.on('error', () => resolve(null))

    setTimeout(() => {
      proc.kill()
      resolve(null)
    }, TIMEOUT_MS)
  })
}

async function getFileToken(): Promise<string | null> {
  try {
    const raw = await readFile(join(homedir(), '.claude', '.credentials.json'), 'utf-8')
    return JSON.parse(raw)?.claudeAiOauth?.accessToken ?? null
  } catch {
    return null
  }
}

function getClaudeToken(): Promise<string | null> {
  if (process.platform === 'darwin') {
    return getKeychainValue('Claude Code-credentials').then((raw) => {
      if (!raw) return null
      try {
        return JSON.parse(raw)?.claudeAiOauth?.accessToken ?? null
      } catch {
        return null
      }
    })
  }
  // Linux: confirmed ~/.claude/.credentials.json (see #51)
  // Windows: unverified — assumed same file-based storage. May need
  // Windows Credential Manager support if this doesn't work.
  return getFileToken()
}

function mapWindow(
  key: string,
  label: string,
  w: { utilization: number; resets_at: string } | null,
  modelOnly?: true
): UsageWindow | null {
  if (!w) return null
  return { key, label, utilization: w.utilization, resetsAt: w.resets_at, modelOnly }
}

async function fetchClaudeUsageWithToken(token: string): Promise<ProviderUsage> {
  const version = await getClaudeVersion()
  const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${token}`,
      'anthropic-beta': 'oauth-2025-04-20',
      'Content-Type': 'application/json',
      'User-Agent': `claude-code/${version}`
    }
  })

  if (res.status === 429) throw new RateLimitError(parseRetryAfter(res))
  if (!res.ok) return usageError(CLAUDE, httpError(res.status, CLAUDE))

  const data = await res.json()
  const windows: UsageWindow[] = [
    mapWindow('fiveHour', '5h', data.five_hour),
    mapWindow('sevenDay', '7d', data.seven_day),
    mapWindow('sevenDayOpus', 'Opus', data.seven_day_opus, true),
    mapWindow('sevenDaySonnet', 'Son.', data.seven_day_sonnet, true)
  ].filter((w): w is UsageWindow => w !== null)

  return { provider: CLAUDE.id, label: CLAUDE.label, windows, error: null, fetchedAt: Date.now() }
}

// ── Codex (ChatGPT backend API) ──────────────────────────────────────

interface CodexAuth {
  accessToken: string
  accountId: string
}

async function getCodexAuth(): Promise<CodexAuth | null> {
  try {
    const raw = await readFile(join(homedir(), '.codex', 'auth.json'), 'utf-8')
    const parsed = JSON.parse(raw)
    const tokens = parsed?.tokens
    if (!tokens?.access_token || !tokens?.account_id) return null
    return { accessToken: tokens.access_token, accountId: tokens.account_id }
  } catch {
    return null
  }
}

function mapCodexWindow(
  key: string,
  label: string,
  w: { used_percent: number; reset_at: number } | null
): UsageWindow | null {
  if (!w) return null
  return {
    key,
    label,
    utilization: w.used_percent,
    resetsAt: new Date(w.reset_at * 1000).toISOString()
  }
}

async function fetchCodexUsageWithToken(auth: CodexAuth): Promise<ProviderUsage> {
  // Electron's net module uses Chromium's HTTP stack (HTTP/2) which bypasses Cloudflare JA3 fingerprint checks.
  // credentials: 'omit' isolates from the app's shared cookie jar — prevents stale `__cf_bm` (Cloudflare
  // bot-manager) cookies from other chatgpt.com traffic (webviews) triggering challenge RST_STREAM on our fetch.
  const res = await net.fetch('https://chatgpt.com/backend-api/wham/usage', {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    credentials: 'omit',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'ChatGPT-Account-Id': auth.accountId,
      'User-Agent': 'codex-cli',
      Accept: 'application/json'
    }
  })

  if (res.status === 429) throw new RateLimitError(parseRetryAfter(res))
  if (!res.ok) return usageError(CODEX, httpError(res.status, CODEX))

  const data = await res.json()
  const rl = data.rate_limit
  const windows: UsageWindow[] = [
    mapCodexWindow('fiveHour', '5h', rl?.primary_window),
    mapCodexWindow('sevenDay', '7d', rl?.secondary_window)
  ].filter((w): w is UsageWindow => w !== null)

  return { provider: CODEX.id, label: CODEX.label, windows, error: null, fetchedAt: Date.now() }
}

// ── Antigravity (`agy usage --json`) ─────────────────────────────────

interface AgyUsageBucket {
  id?: string
  name?: string
  window?: string
  remaining_fraction?: number
  reset_time?: string
}

interface AgyUsageGroup {
  name?: string
  buckets?: AgyUsageBucket[]
}

interface AgyUsageJson {
  command?: { data?: { groups?: AgyUsageGroup[] } }
}

const AGY_AUTH_ERROR_RE =
  /please sign in|unauthenticated|not (?:logged in|signed in|authenticated)|login required/i

async function runAgyUsageJson(): Promise<
  { ok: true; stdout: string } | { ok: false; missing: boolean; error: string }
> {
  const bin = (await whichBinary('agy').catch(() => null)) ?? 'agy'
  return new Promise((resolve) => {
    execFile(bin, ['usage', '--json'], { timeout: TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'ENOENT') {
          resolve({ ok: false, missing: true, error: 'agy not installed' })
          return
        }
        const raw = `${stderr ?? ''}\n${err.message ?? ''}`
        if (AGY_AUTH_ERROR_RE.test(raw)) {
          resolve({
            ok: false,
            missing: false,
            error: `Not logged in — run \`${ANTIGRAVITY.cli} login\` to authenticate`
          })
          return
        }
        resolve({ ok: false, missing: false, error: err.message || 'agy usage failed' })
        return
      }
      resolve({ ok: true, stdout })
    })
  })
}

async function fetchAntigravityUsage(stdout: string): Promise<ProviderUsage> {
  const parsed = JSON.parse(stdout) as AgyUsageJson
  const groups = parsed.command?.data?.groups ?? []
  const windows: UsageWindow[] = []
  for (const group of groups) {
    const isThirdParty = /claude|gpt/i.test(group.name ?? '')
    for (const bucket of group.buckets ?? []) {
      if (
        typeof bucket.remaining_fraction !== 'number' ||
        !Number.isFinite(bucket.remaining_fraction)
      )
        continue
      const utilization = Math.round(Math.min(1, Math.max(0, 1 - bucket.remaining_fraction)) * 100)
      const shortWindow =
        bucket.window === '5h'
          ? '5h'
          : bucket.window === 'weekly'
            ? '7d'
            : (bucket.window ?? bucket.name ?? 'limit')
      const label = isThirdParty ? `3P ${shortWindow}` : shortWindow
      windows.push({
        key: bucket.id ?? `${isThirdParty ? '3p' : 'gemini'}-${shortWindow}`,
        label,
        utilization,
        resetsAt: bucket.reset_time ?? '',
        ...(isThirdParty ? { modelOnly: true } : {})
      })
    }
  }
  return {
    provider: ANTIGRAVITY.id,
    label: ANTIGRAVITY.label,
    windows,
    error: null,
    fetchedAt: Date.now()
  }
}

// ── Custom provider fetcher ─────────────────────────────────────────

async function resolveAuth(config: UsageProviderConfig): Promise<Record<string, string>> {
  const headers: Record<string, string> = {}

  if (config.authType === 'bearer-env' && config.authEnvVar) {
    const token = process.env[config.authEnvVar]
    if (!token) throw new Error(`Env var ${config.authEnvVar} not set`)
    const name = config.authHeaderName || 'Authorization'
    const template = config.authHeaderTemplate || 'Bearer {token}'
    headers[name] = template.replace('{token}', token)
  }

  if (config.authType === 'file-json' && config.authFilePath) {
    const filePath = config.authFilePath.replace(/^~/, homedir())
    const raw = await readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw)
    const paths = Array.isArray(config.authFileTokenPath)
      ? config.authFileTokenPath
      : config.authFileTokenPath
        ? [config.authFileTokenPath]
        : []
    let token: string | null = null
    for (const p of paths) {
      // User-configured dot-path into a user-supplied file — a non-string here
      // is a mis-configuration, which the String() below renders harmlessly.
      token = (getByPath(parsed, p) as string | null | undefined) ?? null
      if (token) break
    }
    if (!token) throw new Error(`Token not found at path: ${paths.join(' | ')}`)
    const name = config.authHeaderName || 'Authorization'
    const template = config.authHeaderTemplate || 'Bearer {token}'
    headers[name] = template.replace('{token}', String(token))
  }

  if (config.authType === 'keychain' && config.authKeychainService) {
    const raw = await getKeychainValue(config.authKeychainService)
    if (!raw) throw new Error(`Keychain entry "${config.authKeychainService}" not found`)
    let token: string = raw
    if (config.authKeychainTokenPath) {
      try {
        const parsed = JSON.parse(raw)
        const found = getByPath(parsed, config.authKeychainTokenPath) as string | null | undefined
        if (!found) throw new Error(`Token not found at path: ${config.authKeychainTokenPath}`)
        token = found
      } catch (e) {
        if (e instanceof SyntaxError) throw new Error('Keychain value is not valid JSON')
        throw e
      }
    }
    const name = config.authHeaderName || 'Authorization'
    const template = config.authHeaderTemplate || 'Bearer {token}'
    headers[name] = template.replace('{token}', String(token))
  }

  if (config.extraHeaders) {
    for (const [k, v] of Object.entries(config.extraHeaders)) {
      headers[k] = v
    }
  }

  return headers
}

function parseResetsAt(value: unknown, format?: string): string {
  if (format === 'unix-s') return new Date(Number(value) * 1000).toISOString()
  if (format === 'unix-ms') return new Date(Number(value)).toISOString()
  return String(value) // assume ISO
}

function resolveLabel(raw: string, mapping: UsageProviderConfig['windowMapping']): string {
  if (mapping.labelMap?.[raw]) return mapping.labelMap[raw]
  return raw
}

function extractWindows(data: unknown, config: UsageProviderConfig): UsageWindow[] {
  const mapping = config.windowMapping
  const windows: UsageWindow[] = []

  if (config.singleWindow) {
    const util = getByPath(data, mapping.utilization)
    if (util == null) return []
    const rawLabel = mapping.label.startsWith('=')
      ? mapping.label.slice(1)
      : String(getByPath(data, mapping.label) ?? mapping.label)
    windows.push({
      key: mapping.key ? String(getByPath(data, mapping.key) ?? 'default') : 'default',
      label: resolveLabel(rawLabel, mapping),
      utilization: Number(util),
      resetsAt: parseResetsAt(getByPath(data, mapping.resetsAt), mapping.resetsAtFormat)
    })
    return windows
  }

  const arr = config.windowsPath ? getByPath(data, config.windowsPath) : data
  if (!Array.isArray(arr)) return []

  for (let i = 0; i < arr.length; i++) {
    const item = arr[i]
    const util = getByPath(item, mapping.utilization)
    if (util == null) continue
    const rawLabel = mapping.label.startsWith('=')
      ? mapping.label.slice(1)
      : String(getByPath(item, mapping.label) ?? `Window ${i + 1}`)
    windows.push({
      key: mapping.key ? String(getByPath(item, mapping.key) ?? `w${i}`) : `w${i}`,
      label: resolveLabel(rawLabel, mapping),
      utilization: Number(util),
      resetsAt: parseResetsAt(getByPath(item, mapping.resetsAt), mapping.resetsAtFormat)
    })
  }

  return windows
}

async function fetchCustomUsage(
  providerId: string,
  providerLabel: string,
  config: UsageProviderConfig
): Promise<ProviderUsage> {
  const meta: ProviderMeta = {
    id: providerId,
    label: providerLabel,
    cli: providerId,
    vendor: providerLabel
  }

  const authHeaders = await resolveAuth(config)
  const res = await net.fetch(config.url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    method: config.method || 'GET',
    credentials: 'omit',
    headers: {
      Accept: 'application/json',
      ...authHeaders
    }
  })

  if (res.status === 429) throw new RateLimitError(parseRetryAfter(res))
  if (!res.ok) return usageError(meta, httpError(res.status, meta))

  const data = await res.json()
  const windows = extractWindows(data, config)

  return { provider: providerId, label: providerLabel, windows, error: null, fetchedAt: Date.now() }
}

// Standalone test for usage config (no caching)
async function testUsageConfig(
  config: UsageProviderConfig
): Promise<{ ok: boolean; windows?: UsageWindow[]; error?: string }> {
  try {
    const authHeaders = await resolveAuth(config)
    const res = await net.fetch(config.url, {
      method: config.method || 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json', ...authHeaders }
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const data = await res.json()
    const windows = extractWindows(data, config)
    if (windows.length === 0)
      return { ok: false, error: 'No windows found — check response mapping' }
    return { ok: true, windows }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

// ── Cache + backoff (per-provider) ──────────────────────────────────

const MIN_INTERVAL_MS = 10_000 // hard floor: never fetch faster than 10s apart
const DEFAULT_TTL_MS = 60_000 // auto-poll cache: 1 minute

const MAX_STALE_FAILURES = 3 // drop cached windows after N consecutive failures

interface CacheEntry {
  result: ProviderUsage
  cachedAt: number
  backoffUntil: number
  tokenHint?: string
  consecutiveFailures: number
}

const cache = new Map<string, CacheEntry>()
let inflight: Promise<ProviderUsage[]> | null = null
let lastFetch: { at: number; results: ProviderUsage[] } | null = null

// Built-in provider IDs that have hardcoded fetchers
const BUILTIN_USAGE_IDS = new Set(['claude', 'codex', 'antigravity'])

function fetchProvider(
  p: ProviderMeta,
  fetcher: () => Promise<ProviderUsage>,
  tokenHint?: string
): Promise<ProviderUsage> {
  let existing = cache.get(p.id)

  // Account changed — discard stale data from different account
  if (existing && tokenHint && existing.tokenHint !== tokenHint) {
    cache.delete(p.id)
    existing = undefined
  }

  // Skip fetch if provider is in backoff — return cached result as-is
  if (existing && Date.now() < existing.backoffUntil) {
    return Promise.resolve(existing.result)
  }

  return withRetry(fetcher)
    .then((result) => {
      cache.set(p.id, {
        result,
        cachedAt: Date.now(),
        backoffUntil: existing?.backoffUntil ?? 0,
        tokenHint,
        consecutiveFailures: 0
      })
      return result
    })
    .catch((e): ProviderUsage => {
      const failures = (existing?.consecutiveFailures ?? 0) + 1
      recordDiagnosticEvent({
        level: failures >= MAX_STALE_FAILURES ? 'warn' : 'info',
        source: 'usage',
        event: 'usage.fetch_error',
        message: `${p.id}: ${e instanceof Error ? e.message : String(e)}`,
        payload: {
          provider: p.id,
          errorName: e instanceof Error ? e.name : null,
          rawMessage: e instanceof Error ? e.message : String(e),
          stack: e instanceof Error ? e.stack : null,
          consecutiveFailures: failures,
          isRateLimit: e instanceof RateLimitError
        }
      })
      if (e instanceof RateLimitError) {
        const backoff = Math.max(e.retryAfterMs, MIN_BACKOFF_MS)
        const backoffUntil = Math.max(existing?.backoffUntil ?? 0, Date.now() + backoff)
        if (existing) {
          existing.backoffUntil = backoffUntil
          existing.consecutiveFailures = failures
        } else {
          cache.set(p.id, {
            result: usageError(p, 'Rate limited'),
            cachedAt: Date.now(),
            backoffUntil,
            tokenHint,
            consecutiveFailures: failures
          })
        }
      }
      const errorMsg = e instanceof RateLimitError ? e.message : friendlyError(e)
      // Preserve last valid windows so UI can show stale data + error indicator —
      // but drop stale windows after N consecutive failures so "9h old" doesn't persist forever.
      if (existing?.result.windows.length && failures < MAX_STALE_FAILURES) {
        const stale = { ...existing.result, error: errorMsg }
        cache.set(p.id, {
          result: stale,
          cachedAt: existing.cachedAt,
          backoffUntil: existing.backoffUntil,
          tokenHint: existing.tokenHint,
          consecutiveFailures: failures
        })
        return stale
      }
      const err = usageError(p, errorMsg)
      cache.set(p.id, {
        result: err,
        cachedAt: Date.now(),
        backoffUntil: existing?.backoffUntil ?? 0,
        tokenHint,
        consecutiveFailures: failures
      })
      return err
    })
}

// ── Handler ──────────────────────────────────────────────────────────

/**
 * The provider rows this needs from `agents`, resolved by the CALLER.
 *
 * Split out because usage is genuinely two things wedged together: an Electron
 * `net.fetch` (which can only run on the host) and a database read (which can only
 * run where the database is). Passing the rows in lets each half live where it
 * belongs — the same inversion as the artifact renderers and the browser ops.
 */
export type UsageProviders = {
  customRows: { id: string; label: string; usage_config: string }[]
  builtinEnabled: Record<string, boolean>
}

function fetchUsage(providers: UsageProviders, force?: boolean): Promise<ProviderUsage[]> {
  const ttl = force ? MIN_INTERVAL_MS : DEFAULT_TTL_MS
  if (lastFetch && Date.now() - lastFetch.at < ttl && cache.size > 0) {
    // Keep the full result, including providers whose login failed before any HTTP fetch.
    return Promise.resolve(lastFetch.results)
  }
  if (inflight) return inflight

  inflight = loadUsageProviders(providers)
    .then((results) => {
      lastFetch = { at: Date.now(), results }
      return results
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

async function loadUsageProviders(providers: UsageProviders): Promise<ProviderUsage[]> {
  const customRows = providers.customRows
  const builtinEnabled = new Map(Object.entries(providers.builtinEnabled))

  const fetchers: Promise<ProviderUsage>[] = []

  if (builtinEnabled.get('claude-code') !== false) {
    const claudeToken = await getClaudeToken()
    if (claudeToken) {
      fetchers.push(
        fetchProvider(CLAUDE, () => fetchClaudeUsageWithToken(claudeToken), claudeToken)
      )
    } else {
      fetchers.push(
        Promise.resolve(usageError(CLAUDE, `Not logged in — run \`${CLAUDE.cli}\` to authenticate`))
      )
    }
  }

  if (builtinEnabled.get('codex') !== false) {
    const codexAuth = await getCodexAuth()
    if (codexAuth) {
      fetchers.push(
        fetchProvider(CODEX, () => fetchCodexUsageWithToken(codexAuth), codexAuth.accessToken)
      )
    } else {
      fetchers.push(
        Promise.resolve(usageError(CODEX, `Not logged in — run \`${CODEX.cli}\` to authenticate`))
      )
    }
  }

  if (builtinEnabled.get('antigravity') !== false) {
    const agyRes = await runAgyUsageJson()
    if (agyRes.ok) {
      fetchers.push(fetchProvider(ANTIGRAVITY, () => fetchAntigravityUsage(agyRes.stdout)))
    } else if (!agyRes.missing) {
      fetchers.push(Promise.resolve(usageError(ANTIGRAVITY, agyRes.error)))
    }
  }

  for (const row of customRows) {
    if (BUILTIN_USAGE_IDS.has(row.id)) continue
    try {
      const config: UsageProviderConfig = JSON.parse(row.usage_config)
      if (!config.enabled) continue
      const meta: ProviderMeta = { id: row.id, label: row.label, cli: row.id, vendor: row.label }
      fetchers.push(fetchProvider(meta, () => fetchCustomUsage(row.id, row.label, config)))
    } catch {
      /* skip corrupt config */
    }
  }

  return Promise.all(fetchers)
}

// Pure op surface shared by the IPC handlers (below) and the tRPC `app.usage`
// router (via setAppDeps). Both transports delegate here (coexistence til slice 5).
export function buildUsageOps() {
  return {
    fetch: (providers: UsageProviders, force?: boolean): Promise<ProviderUsage[]> =>
      fetchUsage(providers, force),
    test: (
      config: UsageProviderConfig
    ): Promise<{ ok: boolean; windows?: UsageWindow[]; error?: string }> => testUsageConfig(config)
  }
}

export function registerUsageHandlers(ipcMain: IpcMain): ReturnType<typeof buildUsageOps> {
  const ops = buildUsageOps()
  ipcMain.handle('usage:fetch', (_e, providers: UsageProviders, force?: boolean) =>
    ops.fetch(providers, force)
  )
  ipcMain.handle('usage:test', (_e, config: UsageProviderConfig) => ops.test(config))
  // Return the ops so the host shares ONE instance with setAppDeps.
  return ops
}

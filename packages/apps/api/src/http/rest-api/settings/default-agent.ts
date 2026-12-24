import type { Express, Response } from 'express'
import {
  clearProjectOverride,
  InvalidSettingValueError,
  NotOverridableError,
  notifySettingsWritten,
  readEffectiveSetting,
  setProjectOverride,
  SettingsService
} from '@slayzone/settings-core/server'
import { settingValueError } from '@slayzone/settings-core/registry'
import {
  DEFAULT_AGENT_KEY,
  formatDefaultAgent,
  parseDefaultAgent,
  type RandomOdds
} from '@slayzone/settings-core/default-agent'
import { DEFAULT_AGENTS } from '@slayzone/terminal-contracts'
import type { RestApiDeps } from '../types'
import { isResolveFailure, queryString, resolveProjectRef } from '../resolve'

/**
 * The default agent setting (`default_agent_id`) for `slay settings default-agent`:
 * one agent, or Random with a pool new tasks pick from (once at create, by its rules).
 *
 * - GET    /api/settings/default-agent?project=<id|name>  → the value that applies
 *          (the project's own, else the hub's), where it comes from, and its meaning
 * - PUT    /api/settings/default-agent  { value }          → the hub's (admin)
 * - PUT    /api/projects/:id/default-agent  { value }      → the project's own
 * - DELETE /api/projects/:id/default-agent                 → back to the hub's
 *
 * `value` is an agent id or `random:<id>,<id>[;odds=…][;skip=…]`; every id must name an agent on this
 * hub (400 otherwise), and a pool needs at least one.
 */

export interface DefaultAgentView {
  value: string | null
  source: 'project' | 'hub' | 'default'
  locked: boolean
  kind: 'agent' | 'random'
  /** `kind: 'agent'`: the agent new tasks get. */
  agentId?: string
  /** `kind: 'random'`: the agents a new task gets one of. */
  pool?: string[]
  /** `kind: 'random'`: `limits` = more often an agent with more of its limit left. */
  odds?: RandomOdds
  /** `kind: 'random'`: percent of a limit from which an agent is not picked; null: never. */
  skipAt?: number | null
}

async function knownAgentIds(db: RestApiDeps['db']): Promise<Set<string>> {
  const rows = await db.all<{ id: string }>('SELECT id FROM agents')
  return new Set(rows.length > 0 ? rows.map((r) => r.id) : DEFAULT_AGENTS.map((a) => a.id))
}

/** Why `value` cannot be the default agent on this hub, or null. Normalizes a pool. */
async function checkValue(
  db: RestApiDeps['db'],
  raw: unknown
): Promise<{ error: string } | { value: string }> {
  if (typeof raw !== 'string') return { error: 'value required' }
  const invalid = settingValueError(DEFAULT_AGENT_KEY, raw)
  if (invalid) return { error: invalid }
  const setting = parseDefaultAgent(raw)
  const ids = setting.kind === 'agent' ? [setting.agentId] : setting.pool
  const known = await knownAgentIds(db)
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length > 0) {
    return {
      error: `Unknown agent${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Known: ${[...known].sort().join(', ')}`
    }
  }
  return { value: formatDefaultAgent(setting) }
}

function viewOf(effective: {
  value: string | null
  source: DefaultAgentView['source']
  locked?: boolean
}): DefaultAgentView {
  const setting = parseDefaultAgent(effective.value)
  return {
    value: effective.value,
    source: effective.source,
    locked: effective.locked === true,
    ...(setting.kind === 'agent'
      ? { kind: 'agent', agentId: setting.agentId }
      : { kind: 'random', pool: setting.pool, odds: setting.odds, skipAt: setting.skipAt })
  }
}

function fail(res: Response, err: unknown): void {
  if (err instanceof InvalidSettingValueError || err instanceof NotOverridableError) {
    res.status(400).json({ ok: false, error: err.message })
    return
  }
  res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
}

export function registerDefaultAgentRoutes(app: Express, deps: RestApiDeps): void {
  app.get('/api/settings/default-agent', async (req, res) => {
    try {
      const ref = queryString(req.query.project)
      let projectId: string | null = null
      if (ref) {
        const resolved = await resolveProjectRef(deps.db, ref)
        if (isResolveFailure(resolved)) {
          res.status(resolved.status).json({ ok: false, error: resolved.error })
          return
        }
        projectId = resolved.row.id
      }
      const effective = await readEffectiveSetting(deps.db, DEFAULT_AGENT_KEY, projectId)
      res.json({ ok: true, data: viewOf(effective) })
    } catch (err) {
      fail(res, err)
    }
  })

  app.put('/api/settings/default-agent', async (req, res) => {
    try {
      const checked = await checkValue(deps.db, (req.body ?? {}).value)
      if ('error' in checked) {
        res.status(400).json({ ok: false, error: checked.error })
        return
      }
      await SettingsService.forDatabase(deps.db).set(DEFAULT_AGENT_KEY, checked.value)
      notifySettingsWritten({ keys: [DEFAULT_AGENT_KEY] })
      const effective = await readEffectiveSetting(deps.db, DEFAULT_AGENT_KEY, null)
      res.json({ ok: true, data: viewOf(effective) })
    } catch (err) {
      fail(res, err)
    }
  })

  app.put('/api/projects/:id/default-agent', async (req, res) => {
    try {
      const resolved = await resolveProjectRef(deps.db, req.params.id)
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const checked = await checkValue(deps.db, (req.body ?? {}).value)
      if ('error' in checked) {
        res.status(400).json({ ok: false, error: checked.error })
        return
      }
      await setProjectOverride(deps.db, resolved.row.id, DEFAULT_AGENT_KEY, checked.value)
      notifySettingsWritten({ keys: [DEFAULT_AGENT_KEY] })
      const effective = await readEffectiveSetting(deps.db, DEFAULT_AGENT_KEY, resolved.row.id)
      res.json({ ok: true, data: viewOf(effective) })
    } catch (err) {
      fail(res, err)
    }
  })

  app.delete('/api/projects/:id/default-agent', async (req, res) => {
    try {
      const resolved = await resolveProjectRef(deps.db, req.params.id)
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      await clearProjectOverride(deps.db, resolved.row.id, DEFAULT_AGENT_KEY)
      notifySettingsWritten({ keys: [DEFAULT_AGENT_KEY] })
      const effective = await readEffectiveSetting(deps.db, DEFAULT_AGENT_KEY, resolved.row.id)
      res.json({ ok: true, data: viewOf(effective) })
    } catch (err) {
      fail(res, err)
    }
  })
}

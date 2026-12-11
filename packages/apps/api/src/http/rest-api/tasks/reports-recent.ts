/**
 * GET /api/reports/recent?limit=&before= — the newest agent reports across every task
 * (notes, done, blocked, replies, todos), newest first: the Activity view's read, for
 * the Claude app's `activity` and `inbox`. `before` = an ISO time to page back from;
 * `limit` 1-500 (default 50). On a hub with login the query reads only the caller's
 * projects (so `limit` counts their rows, and nothing says when others were active),
 * and the owner gate then cuts any task of those they may not see
 * (`http-owner-policy.ts`).
 */
import type { Express } from 'express'
import { listRecentReports } from '@slayzone/task/server'
import { ownedProjectIdsOrAll } from '../../owner-scope'
import type { RestApiDeps } from '../types'

export function registerRecentReportsRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/reports/recent', async (req, res) => {
    const limit = Number(req.query.limit ?? 50)
    const before =
      typeof req.query.before === 'string' && req.query.before ? req.query.before : undefined
    if (!Number.isInteger(limit) || limit < 1) {
      res.status(400).json({ ok: false, error: 'limit must be a positive whole number' })
      return
    }
    try {
      const rows = await listRecentReports(deps.db, {
        limit: Math.min(limit, 500),
        before,
        projectIds: await ownedProjectIdsOrAll()
      })
      res.json({ ok: true, data: rows })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

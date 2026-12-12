import type { Express } from 'express'
import type { RestApiDeps } from './types'

export function registerUsageRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/usage', async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!deps.fetchProviderUsage) {
      res
        .status(503)
        .json({ ok: false, error: 'Provider usage requires the SlayZone desktop app.' })
      return
    }

    try {
      res.json({ ok: true, data: await deps.fetchProviderUsage() })
    } catch {
      res
        .status(502)
        .json({ ok: false, error: 'Could not load provider usage from SlayZone desktop.' })
    }
  })
}

import type { Express } from 'express'
import type { RestApiDeps } from '../types'

export function registerOpenArtifactRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/open-artifact/:id', async (req, res) => {
    const artifactId = req.params.id
    const row = (await deps.db
      .prepare('SELECT task_id FROM task_artifacts WHERE id = ?')
      .get(artifactId)) as { task_id: string } | undefined
    if (!row) {
      res.status(404).json({ error: 'Artifact not found' })
      return
    }
    const taskId = row.task_id
    // A chat agent's default open (no `--open`): each app window decides by its
    // user's "Open new artifacts in panel".
    const fromChatAgent =
      (req.body as { fromChatAgent?: unknown } | undefined)?.fromChatAgent === true
    const payload = fromChatAgent ? { taskId, artifactId, fromChatAgent } : { taskId, artifactId }
    deps.notifyRenderer({ taskIds: [taskId], kinds: ['artifacts'] })
    deps.menu?.emit('open-artifact', payload)
    deps.legacyBroadcast?.('app:open-artifact', payload) // slice 5: drop legacy send
    res.json({ ok: true })
  })
}

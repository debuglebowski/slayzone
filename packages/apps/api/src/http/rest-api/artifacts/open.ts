import type { Express } from 'express'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Show an artifact in its task's artifacts panel (`slay tasks artifacts open`, and
 * `create` / `upload` with their default open). Always that panel: a panel of the
 * artifact's own is the layout's business (`slay panels layout open artifact`).
 */
export function registerOpenArtifactRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/open-artifact/:id', async (req, res) => {
    const resolved = await resolveByIdPrefix<{ id: string; task_id: string; title: string }>(
      deps.db,
      'task_artifacts',
      req.params.id,
      'Artifact',
      'id, task_id, title',
      { ambiguousLabel: 'artifact id' }
    )
    if (isResolveFailure(resolved)) {
      res.status(resolved.status).json({ ok: false, error: resolved.error })
      return
    }
    const { id: artifactId, task_id: taskId, title } = resolved.row
    // A chat agent's default open (no `--open`): each app window decides by its
    // user's "Open new artifacts in panel".
    const fromChatAgent =
      (req.body as { fromChatAgent?: unknown } | undefined)?.fromChatAgent === true
    const payload = fromChatAgent ? { taskId, artifactId, fromChatAgent } : { taskId, artifactId }
    deps.notifyRenderer({ taskIds: [taskId], kinds: ['artifacts'] })
    deps.menu?.emit('open-artifact', payload)
    deps.legacyBroadcast?.('app:open-artifact', payload) // slice 5: drop legacy send
    res.json({ ok: true, data: { id: artifactId, title } })
  })
}

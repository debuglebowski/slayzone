import type { Express } from 'express'
import { startMainPty, extractMainTaskId } from './_start-main'
import type { RestApiDeps } from '../types'
import { NOT_AVAILABLE_STANDALONE } from '../types'
import { sendChatError } from '../chat/_chat'

const AUTO_START_TIMEOUT_MS = 5_000

export function registerPtySubmitRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/pty/:id/submit', async (req, res) => {
    const pty = deps.pty
    if (!pty) {
      res.status(501).json({ error: NOT_AVAILABLE_STANDALONE })
      return
    }
    const text = req.body?.text
    if (typeof text !== 'string') {
      res.status(400).json({ error: 'Body must include "text" string' })
      return
    }
    const id = req.params.id
    if (!pty.hasLivePty(id)) {
      const taskId = await extractMainTaskId(deps, id)
      if (taskId) {
        const r = await startMainPty(deps, pty, taskId, { timeoutMs: AUTO_START_TIMEOUT_MS })
        if (r === 'no-window') {
          res.status(503).json({ error: 'No window available' })
          return
        }
        if (r === 'timeout') {
          res.status(504).json({ error: 'PTY start timed out' })
          return
        }
        if (r === 'error') {
          res.status(500).json({ error: 'Renderer reported start failure' })
          return
        }
      }
    }
    try {
      const ok = await pty.submitPty(id, text)
      if (!ok) {
        res.status(404).json({ error: 'PTY session could not accept input' })
        return
      }
      res.json({ ok: true })
    } catch (error) {
      sendChatError(res, error)
    }
  })
}

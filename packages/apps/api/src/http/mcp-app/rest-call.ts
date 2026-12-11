import { AsyncLocalStorage } from 'node:async_hooks'
import express from 'express'
import {
  currentSecurityContext,
  routeOf,
  runWithSecurityContext
} from '@slayzone/platform/security-log'
import { jsonBodyParser } from '../json-body'
import { InjectTooLarge, injectRequest } from './inject'
import { registerRestApi } from '../rest-api'
import { computerErrorMiddleware } from '../rest-api/computer-frame-limit'
import { bindRestPrincipal } from '../rest-api/principal'
import type { RestApiDeps, RestPrincipal } from '../rest-api/types'

/**
 * How an AI-app tool (`mcp-app/`) does anything: it calls the hub's REST API, the same
 * routes `slay` calls, IN PROCESS and as the signed-in user. So the Claude app can do
 * exactly what `slay` can, through exactly the same checks: the account-role gate
 * (admin-policy.ts), the owner gate (http-owner-policy.ts: ids checked, lists cut to
 * the caller's rows) and the move lock all run on every call, fail closed.
 *
 * The routes are registered on a PRIVATE Express app nothing listens on: requests are
 * injected (`inject.ts`), never sent over a socket, and the caller's verified principal
 * is bound to each injected request the way the hub's bearer gate binds it
 * (`bindRestPrincipal`). A call that has not answered after {@link CALL_TIMEOUT_MS}
 * answers 504.
 */
export interface RestCallRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  query?: Record<string, string | number | boolean | undefined>
  /** A JSON body. */
  body?: unknown
  /** A raw text body (routes whose body IS the bytes, e.g. artifact content). */
  text?: string
  /** Extra request headers (e.g. `range`); never identity — the caller is bound, not sent. */
  headers?: { range?: string }
}

export interface RestCallResult {
  status: number
  /** The parsed JSON body; undefined when the answer was not JSON (text routes). */
  json: unknown
  text: string
}

/** How long one call may take before it answers 504 (the route sees a dropped connection). */
export const CALL_TIMEOUT_MS = 60_000

/** The largest answer a tool reads (bigger ones answer 502 and are not buffered further). */
export const MAX_ANSWER_BYTES = 8 * 1024 * 1024

export type RestCall = (principal: RestPrincipal, req: RestCallRequest) => Promise<RestCallResult>

/** `register` is for tests (a probe route); the hub always serves the whole REST API. */
export function createRestCall(
  deps: RestApiDeps,
  register: (app: express.Express, deps: RestApiDeps) => void = registerRestApi
): RestCall {
  const callers = new AsyncLocalStorage<RestPrincipal>()
  const app = express()
  // Bind the caller before anything else runs; audit lines name the inner route.
  app.use((req, _res, next) => {
    const principal = callers.getStore()
    if (!principal) {
      next(new Error('REST call without a caller'))
      return
    }
    bindRestPrincipal(req, principal)
    const ctx = currentSecurityContext()
    runWithSecurityContext(
      { actor: principal.userId, ip: ctx?.ip ?? null, route: routeOf(req.method, req.url) },
      () => next()
    )
  })
  app.use(jsonBodyParser())
  register(app, deps)
  app.use(computerErrorMiddleware)

  return async (principal, req) => {
    const query = new URLSearchParams()
    for (const [k, v] of Object.entries(req.query ?? {}))
      if (v !== undefined) query.set(k, String(v))
    const url = query.size ? `${req.path}?${query}` : req.path
    const headers: Record<string, string> = {}
    if (req.headers?.range) headers.range = req.headers.range
    if (req.text !== undefined) headers['content-type'] = 'text/plain; charset=utf-8'
    else if (req.body !== undefined) headers['content-type'] = 'application/json'
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), CALL_TIMEOUT_MS)
    let res: Awaited<ReturnType<typeof injectRequest>>
    try {
      res = await callers.run(principal, () =>
        injectRequest(app, {
          method: req.method,
          url,
          headers,
          ...(req.text !== undefined
            ? { body: req.text }
            : req.body !== undefined
              ? { body: JSON.stringify(req.body) }
              : {}),
          signal: abort.signal,
          maxBytes: MAX_ANSWER_BYTES
        })
      )
    } catch (err) {
      if (err instanceof InjectTooLarge) {
        return {
          status: 502,
          json: { ok: false, error: 'The answer is too large to read here' },
          text: ''
        }
      }
      if (abort.signal.aborted) {
        return {
          status: 504,
          json: { ok: false, error: 'SlayZone took too long to answer' },
          text: ''
        }
      }
      throw err
    } finally {
      clearTimeout(timer)
    }
    const text = res.body.toString('utf8')
    let json: unknown
    if (String(res.headers['content-type'] ?? '').includes('application/json')) {
      try {
        json = JSON.parse(text)
      } catch {
        json = undefined
      }
    }
    return { status: res.status, json, text }
  }
}

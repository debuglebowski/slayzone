import { AsyncLocalStorage } from 'node:async_hooks'
import express from 'express'
import inject from 'light-my-request'
import {
  currentSecurityContext,
  routeOf,
  runWithSecurityContext
} from '@slayzone/platform/security-log'
import { jsonBodyParser } from '../json-body'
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
 * injected (light-my-request), never sent over a socket, and the caller's verified
 * principal is bound to each injected request the way the hub's bearer gate binds it
 * (`bindRestPrincipal`). Private because injection patches the app's request and
 * response prototypes; the app that serves real traffic is never touched.
 */
export interface RestCallRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  query?: Record<string, string | number | boolean | undefined>
  /** A JSON body. */
  body?: unknown
  /** A raw text body (routes whose body IS the bytes, e.g. artifact content). */
  text?: string
}

export interface RestCallResult {
  status: number
  /** The parsed JSON body; undefined when the answer was not JSON (text routes). */
  json: unknown
  text: string
}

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
    const query: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) query[k] = String(v)
    // Awaited INSIDE `run`: injection starts when its result is awaited, and the
    // caller must be in context then.
    const res = await callers.run(
      principal,
      async () =>
        await inject(app, {
          method: req.method,
          url: req.path,
          query,
          ...(req.text !== undefined
            ? { payload: req.text, headers: { 'content-type': 'text/plain; charset=utf-8' } }
            : req.body !== undefined
              ? { payload: req.body as object }
              : {})
        })
    )
    let json: unknown
    if (String(res.headers['content-type'] ?? '').includes('application/json')) {
      try {
        json = res.json()
      } catch {
        json = undefined
      }
    }
    return { status: res.statusCode, json, text: res.payload }
  }
}

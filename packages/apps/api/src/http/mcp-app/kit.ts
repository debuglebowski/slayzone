import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import type { ZodRawShape, z } from 'zod'
import type { RestPrincipal } from '../rest-api/types'
import type { RestCall, RestCallRequest } from './rest-call'

/**
 * The AI-app tool kit (docs/plans/claude-app-connector.md, "control SlayZone from
 * Claude"). The tools are built for a PERSON talking to the Claude app, often by voice:
 *
 * - Things are named, not numbered: a task is its id, an id prefix, or words from its
 *   title ({@link resolveTask}); several matches answer "which one?" with the list.
 * - Every answer starts with one plain sentence Claude can say out loud; the details
 *   follow as compact JSON for Claude to draw on.
 * - Every tool only calls the hub's REST API as the caller ({@link RestCall}), so it can
 *   never do more than `slay` can for that account.
 */

export interface AppToolContext {
  principal: RestPrincipal
  /** One REST call as the caller; refusals come back as {@link ToolFailure}. */
  api: <T = unknown>(req: RestCallRequest) => Promise<T>
  /** The same call, answered as is (status + body): for a tool that handles a refusal. */
  raw: RestCall extends (p: RestPrincipal, r: infer R) => infer A ? (req: R) => A : never
}

export interface ToolReply {
  [key: string]: unknown
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

export interface AppTool<S extends ZodRawShape = ZodRawShape> {
  name: string
  title: string
  description: string
  input: S
  /** `readOnly` read-only; otherwise `destructive` says whether it removes or ends things. */
  hints:
    | { readOnly: true }
    | {
        readOnly: false
        destructive: boolean
        idempotent: boolean
        /** It reaches past SlayZone: it sets an agent acting on a computer. */
        openWorld?: boolean
      }
  run: (args: z.infer<z.ZodObject<S>>, ctx: AppToolContext) => Promise<ToolReply>
}

export const defineTool = <S extends ZodRawShape>(tool: AppTool<S>): AppTool =>
  tool as unknown as AppTool

export function annotationsOf(tool: AppTool): ToolAnnotations {
  return tool.hints.readOnly
    ? { title: tool.title, readOnlyHint: true, openWorldHint: false }
    : {
        title: tool.title,
        readOnlyHint: false,
        destructiveHint: tool.hints.destructive,
        idempotentHint: tool.hints.idempotent,
        openWorldHint: tool.hints.openWorld ?? false
      }
}

/** A refusal a tool answers as an error: the hub's own message, said plainly. */
export class ToolFailure extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
    this.name = 'ToolFailure'
  }
}

/** The answer: a sentence to say, then the details (compact JSON). */
export function reply(say: string, details?: unknown): ToolReply {
  const text = details === undefined ? say : `${say}\n\n${JSON.stringify(details)}`
  return { content: [{ type: 'text', text }] }
}

export function failure(message: string): ToolReply {
  return { content: [{ type: 'text', text: message }], isError: true }
}

/** Opens the task in the SlayZone app. */
export const taskLink = (taskId: string): string => `slayzone://task/${taskId}`

/** `n thing(s)`. */
export const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`

/** The REST error message of a refused call (`{ ok: false, error }` or `{ error }`). */
function errorOf(status: number, json: unknown, text: string): string {
  // A server fault's message is about the hub's insides (SQL, paths), not for the app:
  // the hub's own log has it.
  if (status >= 500 && status !== 502 && status !== 503 && status !== 504) {
    console.error(`[mcp-app] hub answered ${status}:`, errorText(json, text))
    return 'Something went wrong in SlayZone. Try again.'
  }
  return errorText(json, text, status)
}

function errorText(json: unknown, text: string, status?: number): string {
  if (json && typeof json === 'object' && 'error' in json) {
    const e = (json as { error: unknown }).error
    if (typeof e === 'string' && e) return e
  }
  if (status === 404) return 'Not found'
  return text.slice(0, 300) || `The hub refused the request (${status ?? 'error'})`
}

/** The tool context for one call, as the caller `extra.authInfo` names. */
export function toolContext(call: RestCall, principal: RestPrincipal): AppToolContext {
  return {
    principal,
    raw: (req) => call(principal, req),
    api: async <T>(req: RestCallRequest): Promise<T> => {
      const res = await call(principal, req)
      if (res.status >= 400)
        throw new ToolFailure(errorOf(res.status, res.json, res.text), res.status)
      if (res.json === undefined) return res.text as T
      const body = res.json as { ok?: boolean; data?: unknown }
      if (body && typeof body === 'object' && body.ok === false)
        throw new ToolFailure(errorOf(res.status, res.json, res.text), res.status)
      return (body && typeof body === 'object' && 'data' in body ? body.data : body) as T
    }
  }
}

/**
 * The caller of one MCP request: the principal `/mcp` put on `req.auth`
 * (`mcpAuthInfo`). Null without one — an app tool is never served without login.
 */
export function principalOf(extra: unknown): RestPrincipal | null {
  const info = (extra as { authInfo?: AuthInfo } | undefined)?.authInfo
  const userId = info?.clientId
  const role = info?.extra?.role
  if (typeof userId !== 'string' || !userId || (role !== 'admin' && role !== 'user')) return null
  const client = info?.extra?.client
  return {
    userId,
    role,
    orgId: null,
    scopes: (info?.scopes ?? []) as RestPrincipal['scopes'],
    ...(typeof client === 'string' ? { client } : {})
  }
}

// ── names → things ──────────────────────────────────────────────────────────────

export interface TaskRef {
  id: string
  title: string
  status?: string
  project_name?: string
}

const ID_LIKE = /^[0-9a-f][0-9a-f-]{3,35}$/i

/**
 * A task by id, id prefix, or words from its title (search over title and
 * description, archived included). One clear match wins: the only one, or the only
 * one whose title is exactly the words. Otherwise a {@link ToolFailure} that lists
 * the candidates, so Claude can ask which one.
 */
export async function resolveTask(
  ctx: AppToolContext,
  ref: string,
  opts: { project?: string } = {}
): Promise<TaskRef> {
  const words = ref.trim()
  if (!words) throw new ToolFailure('Say which task.')
  if (ID_LIKE.test(words)) {
    const res = await ctx.raw({ method: 'GET', path: `/api/tasks/${encodeURIComponent(words)}` })
    if (res.status === 200) {
      const task = (res.json as { data: TaskRef }).data
      return { id: task.id, title: task.title, status: task.status }
    }
    if (res.status !== 404)
      throw new ToolFailure(errorOf(res.status, res.json, res.text), res.status)
  }
  const found = await ctx.api<TaskRef[]>({
    method: 'GET',
    path: '/api/tasks/search',
    query: { q: words, limit: 10, ...(opts.project ? { project: opts.project } : {}) }
  })
  if (found.length === 1) return found[0]!
  const exact = found.filter((t) => t.title.trim().toLowerCase() === words.toLowerCase())
  if (exact.length === 1) return exact[0]!
  if (found.length === 0) throw new ToolFailure(`No task matches "${words}".`, 404)
  throw new ToolFailure(
    `Several tasks match "${words}". Which one? ` +
      found
        .map((t) => `"${t.title}" (${t.project_name ?? 'no project'}, id ${t.id.slice(0, 8)})`)
        .join('; '),
    409
  )
}

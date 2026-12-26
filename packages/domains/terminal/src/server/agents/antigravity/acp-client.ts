/**
 * AcpClient — zero-dependency JSON-RPC 2.0 client over stdio for the
 * Antigravity CLI's `agy acp` subprocess.
 *
 * Responsibility is strictly JSON-RPC framing: line parsing, request-id
 * correlation (preserving both string and number IDs), server-request
 * dispatch, and notifications. No Antigravity/ACP domain semantics live here.
 *
 * @module agents/antigravity/acp-client
 */

export type JsonRpcId = string | number

export interface JsonRpcError {
  code: number
  message: string
  data?: unknown
}

export interface AcpClientOptions {
  /** Write one framed JSON line to child stdin (newline appended by transport). */
  write: (line: string) => void
  /** Server→client notification (method, no id). */
  onNotification?: (method: string, params: unknown) => void
  /**
   * Server→client request (method + id). Handler must eventually call
   * `respond(id, ...)` or `respondError(id, ...)`.
   */
  onServerRequest?: (method: string, params: unknown, id: JsonRpcId) => void
  /** Diagnostic hook for unparseable / malformed inbound lines. */
  onParseError?: (line: string, err: unknown) => void
}

interface PendingRequest {
  resolve: (result: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout | null
}

/** Error thrown when the server replies with a JSON-RPC `error` object. */
export class AcpRpcError extends Error {
  readonly code: number
  readonly data: unknown
  constructor(err: JsonRpcError) {
    super(err.message)
    this.name = 'AcpRpcError'
    this.code = err.code
    this.data = err.data
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000

export class AcpClient {
  private readonly opts: AcpClientOptions
  private nextId = 1
  private readonly pending = new Map<JsonRpcId, PendingRequest>()
  private disposed = false

  constructor(opts: AcpClientOptions) {
    this.opts = opts
  }

  /**
   * Issue a JSON-RPC request. Resolves with `result`, rejects with
   * `AcpRpcError` on a JSON-RPC error reply, or a plain `Error` on timeout /
   * disposal. `timeoutMs <= 0` disables the timeout.
   */
  request<T = unknown>(
    method: string,
    params?: unknown,
    timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
  ): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('AcpClient disposed'))
    const id = this.nextId++
    const envelope = JSON.stringify(
      params === undefined ? { jsonrpc: '2.0', id, method } : { jsonrpc: '2.0', id, method, params }
    )
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id)
              reject(new Error(`ACP request '${method}' timed out after ${timeoutMs}ms`))
            }, timeoutMs)
          : null
      timer?.unref?.()
      this.pending.set(id, {
        resolve: resolve as (r: unknown) => void,
        reject,
        timer
      })
      try {
        this.opts.write(envelope)
      } catch (err) {
        this.pending.delete(id)
        if (timer) clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  /** Fire-and-forget JSON-RPC notification (no id, no response expected). */
  notify(method: string, params?: unknown): void {
    if (this.disposed) return
    this.opts.write(
      JSON.stringify(
        params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }
      )
    )
  }

  /** Reply to a server→client request with a success result (preserves exact `id`). */
  respond(id: JsonRpcId, result: unknown): void {
    if (this.disposed) return
    this.opts.write(JSON.stringify({ jsonrpc: '2.0', id, result: result ?? null }))
  }

  /** Reply to a server→client request with an error (preserves exact `id`). */
  respondError(id: JsonRpcId, code: number, message: string, data?: unknown): void {
    if (this.disposed) return
    this.opts.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: data === undefined ? { code, message } : { code, message, data }
      })
    )
  }

  /**
   * Feed one stdout line. Routes responses to pending requests, server
   * requests to `onServerRequest`, and notifications to `onNotification`.
   * Never throws.
   */
  handleLine(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: Record<string, unknown>
    try {
      const parsed = JSON.parse(trimmed)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        this.opts.onParseError?.(trimmed, new Error('non-object JSON-RPC message'))
        return
      }
      msg = parsed as Record<string, unknown>
    } catch (err) {
      this.opts.onParseError?.(trimmed, err)
      return
    }

    const hasId = msg.id !== undefined && msg.id !== null
    const isResponse = hasId && ('result' in msg || 'error' in msg) && !('method' in msg)

    if (isResponse) {
      this.resolvePending(msg.id as JsonRpcId, msg)
      return
    }

    if (typeof msg.method === 'string') {
      if (hasId) {
        this.opts.onServerRequest?.(msg.method, msg.params, msg.id as JsonRpcId)
      } else {
        this.opts.onNotification?.(msg.method, msg.params)
      }
      return
    }

    this.opts.onParseError?.(trimmed, new Error('unrecognized JSON-RPC message shape'))
  }

  /** Response-only lane while event consumption waits for storage. */
  handleControlLine(line: string): boolean {
    let msg: Record<string, unknown> | null
    try {
      msg = JSON.parse(line)
    } catch {
      return false
    }
    if (
      !msg ||
      typeof msg !== 'object' ||
      Array.isArray(msg) ||
      msg.id == null ||
      !('result' in msg || 'error' in msg) ||
      'method' in msg
    )
      return false
    this.resolvePending(msg.id as JsonRpcId, msg)
    return true
  }

  private resolvePending(id: JsonRpcId, msg: Record<string, unknown>): void {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    if (pending.timer) clearTimeout(pending.timer)
    if ('error' in msg && msg.error) {
      const e = msg.error as JsonRpcError
      pending.reject(new AcpRpcError(e))
    } else {
      pending.resolve(msg.result)
    }
  }

  /** Reject every pending request and stop accepting new ones. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const [id, pending] of this.pending) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(new Error('Antigravity ACP connection closed'))
      this.pending.delete(id)
    }
  }
}

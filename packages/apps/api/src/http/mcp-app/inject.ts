import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import type { RequestListener } from 'node:http'

/**
 * Run one request through a Node request listener (an Express app) in process: no
 * socket, no port. The request and response are Node's OWN classes, so Express treats
 * them exactly like a real request; the answer is captured by overriding `write` /
 * `end` on the response INSTANCE.
 *
 * Why not light-my-request: handed an Express app, it rewrites the prototypes of
 * Express's shared `request` / `response` objects, which every Express app in the
 * process inherits. The next real `/mcp` response then wrote through its fake writer
 * and crashed the hub. Nothing here touches a prototype: Express re-parents `req` and
 * `res` onto its own prototypes, and own properties (the overrides) survive that.
 */
export interface InjectRequest {
  method: string
  url: string
  headers?: Record<string, string>
  body?: string | Buffer
  /** Aborting ends the request as a dropped connection: `close` on both sides, rejected. */
  signal?: AbortSignal
  /** Answers larger than this abort the request and reject ({@link InjectTooLarge}). */
  maxBytes?: number
}

/** The answer grew past `maxBytes`. */
export class InjectTooLarge extends Error {
  constructor(readonly maxBytes: number) {
    super(`answer larger than ${maxBytes} bytes`)
  }
}

/** The caller aborted (`signal`). */
export class InjectAborted extends Error {
  constructor() {
    super('request aborted')
  }
}

export interface InjectResponse {
  status: number
  headers: Record<string, string | string[] | number | undefined>
  body: Buffer
}

export function injectRequest(
  listener: RequestListener,
  input: InjectRequest
): Promise<InjectResponse> {
  return new Promise((resolve, reject) => {
    const socket = new Socket()
    const req = new IncomingMessage(socket)
    req.method = input.method
    req.url = input.url
    req.httpVersion = '1.1'
    req.httpVersionMajor = 1
    req.httpVersionMinor = 1
    const body =
      input.body === undefined
        ? undefined
        : Buffer.isBuffer(input.body)
          ? input.body
          : Buffer.from(input.body)
    const headers: Record<string, string> = { host: 'localhost' }
    for (const [k, v] of Object.entries(input.headers ?? {})) headers[k.toLowerCase()] = v
    if (body) headers['content-length'] = String(body.length)
    req.headers = headers
    req.rawHeaders = Object.entries(headers).flat()
    if (body) req.push(body)
    req.push(null)
    req.complete = true

    const res = new ServerResponse(req)
    const chunks: Buffer[] = []
    let size = 0
    let ended = false
    /** The request is over for the caller: the route sees a dropped connection. */
    const drop = (err: Error): void => {
      if (ended) return
      ended = true
      input.signal?.removeEventListener('abort', onAbort)
      reject(err)
      process.nextTick(() => {
        req.destroy()
        res.emit('close')
        socket.destroy()
      })
    }
    const onAbort = (): void => drop(new InjectAborted())
    if (input.signal?.aborted) {
      reject(new InjectAborted())
      return
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })
    const chunk = (data: unknown, encoding?: unknown): void => {
      if (ended || data === undefined || data === null || typeof data === 'function') return
      const buf = Buffer.isBuffer(data)
        ? data
        : data instanceof Uint8Array
          ? Buffer.from(data)
          : Buffer.from(
              String(data),
              typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'
            )
      size += buf.length
      if (input.maxBytes !== undefined && size > input.maxBytes) {
        drop(new InjectTooLarge(input.maxBytes))
        return
      }
      chunks.push(buf)
    }
    const own = res as unknown as Record<string, unknown>
    own.write = (data: unknown, encoding?: unknown, cb?: unknown): boolean => {
      if (ended) return false
      if (!res.headersSent) res.writeHead(res.statusCode)
      chunk(data, encoding)
      const done = typeof encoding === 'function' ? encoding : cb
      if (typeof done === 'function') process.nextTick(done as () => void)
      return true
    }
    own.end = (data?: unknown, encoding?: unknown, cb?: unknown): ServerResponse => {
      if (ended) return res
      if (!res.headersSent) res.writeHead(res.statusCode)
      chunk(data, encoding)
      if (ended) return res
      ended = true
      input.signal?.removeEventListener('abort', onAbort)
      own.finished = true
      const done =
        typeof data === 'function' ? data : typeof encoding === 'function' ? encoding : cb
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: Buffer.concat(chunks) })
      process.nextTick(() => {
        if (typeof done === 'function') (done as () => void)()
        res.emit('finish')
        res.emit('close')
        req.emit('close')
        socket.destroy()
      })
      return res
    }
    try {
      listener(req, res)
    } catch (err) {
      drop(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

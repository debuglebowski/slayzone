/**
 * Capture MCP tool registrations without spinning up a real McpServer.
 * Stubs the `tool(name, description, schema, [annotations,] handler)` signature; tests
 * can then invoke handlers directly.
 *
 * Usage:
 *   const stub = captureMcpServer()
 *   registerCreateTaskTool(stub.server as never, { db, notifyRenderer })
 *   const res = await stub.invoke('create_task', { projectId, title: 'x' })
 */

type ToolHandler = (input: unknown, extra?: unknown) => unknown | Promise<unknown>

/** MCP tool annotations (`title`, `readOnlyHint`, `destructiveHint`, …). */
export type CapturedAnnotations = Record<string, unknown>

interface CapturedTool {
  name: string
  description: string
  schema: Record<string, unknown>
  /** Absent when the tool registered none. */
  annotations?: CapturedAnnotations
  handler: ToolHandler
}

export interface CapturedMcpServer {
  server: {
    tool(name: string, description: string, ...rest: unknown[]): unknown
  }
  tools: Map<string, CapturedTool>
  invoke(name: string, input?: unknown, extra?: unknown): Promise<unknown>
  has(name: string): boolean
  get(name: string): CapturedTool | undefined
}

export function captureMcpServer(): CapturedMcpServer {
  const tools = new Map<string, CapturedTool>()

  const server = {
    tool(name: string, description: string, ...rest: unknown[]) {
      const handler = rest[rest.length - 1] as ToolHandler
      const schema = (rest.length > 1 ? rest[0] : {}) as Record<string, unknown>
      const annotations = rest.length > 2 ? (rest[1] as CapturedAnnotations) : undefined
      tools.set(name, { name, description, schema, annotations, handler })
      return undefined
    }
  }

  return {
    server,
    tools,
    has(name) {
      return tools.has(name)
    },
    get(name) {
      return tools.get(name)
    },
    async invoke(name, input, extra) {
      const tool = tools.get(name)
      if (!tool) throw new Error(`No tool registered: ${name}`)
      return await tool.handler(input ?? {}, extra)
    }
  }
}

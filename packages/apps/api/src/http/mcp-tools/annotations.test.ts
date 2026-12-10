/**
 * Every MCP tool says what it is to the people and clients that see it: a `title`, and
 * whether it only reads or may destroy (MCP tool annotations). The Claude app shows the
 * title in its tool permissions and decides what to confirm from the hints; Anthropic's
 * connector directory requires both on every tool.
 */
import { describe, expect, test } from 'vitest'
import { captureMcpServer } from '../../../../../shared/test-utils/mcp-harness.js'
import { registerMcpTools } from './index.js'

const stub = captureMcpServer()
registerMcpTools(stub.server as never, { db: {} as never, notifyRenderer: () => {} })

describe('MCP tool annotations', () => {
  test('registers tools', () => {
    expect(stub.tools.size).toBeGreaterThan(0)
  })

  for (const [name, tool] of stub.tools) {
    test(`${name}: a title and its read/destroy hints`, () => {
      const a = tool.annotations
      expect(a, 'annotations').toBeDefined()
      expect(typeof a?.title).toBe('string')
      expect(String(a?.title ?? '').length).toBeGreaterThan(0)
      expect(typeof a?.readOnlyHint).toBe('boolean')
      if (a?.readOnlyHint === false) expect(typeof a.destructiveHint).toBe('boolean')
    })
  }

  test('only delete_task is destructive', () => {
    const destructive = [...stub.tools.values()]
      .filter((t) => t.annotations?.destructiveHint === true)
      .map((t) => t.name)
    expect(destructive).toEqual(['delete_task'])
  })
})

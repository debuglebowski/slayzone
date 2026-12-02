import { describe, expect, test } from 'vitest'
import { parseTreeDisplay } from './tree-display'

describe('closed temporary tasks', () => {
  test('hidden by default; a saved "show temporary" from before the rename does not turn them on', () => {
    expect(parseTreeDisplay(null).treeShowClosedTemporary).toBe(false)
    expect(parseTreeDisplay({ treeShowTemporary: true }).treeShowClosedTemporary).toBe(false)
    expect(parseTreeDisplay({ treeShowClosedTemporary: true }).treeShowClosedTemporary).toBe(true)
  })
})

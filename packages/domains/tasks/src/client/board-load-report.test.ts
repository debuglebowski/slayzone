import { expect, it } from 'vitest'
import { boardDeltaPayload, boardLoadPayload, boardSizePayload } from './board-load-report'

it('encodes the reason as one boolean key a renderer diagnostic keeps', () => {
  expect(boardLoadPayload('default', 'boot')).toEqual({ extraHub: false, boot: true })
  expect(boardLoadPayload('extra', 'unscoped-event')).toEqual({
    extraHub: true,
    unscopedEvent: true
  })
  expect(boardLoadPayload('default', 'patch-fallback:too-many-rows')).toEqual({
    extraHub: false,
    patchFallback_too_many_rows: true
  })
  for (const key of Object.keys(boardLoadPayload('extra', 'parts-fallback:lists-failed')))
    expect(key).toMatch(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
})

it('a reconnect a hub could not answer as a delta names why', () => {
  expect(boardLoadPayload('extra', 'reconnect:epoch')).toEqual({
    extraHub: true,
    reconnect_epoch: true
  })
})

it('a whole board that landed: its size in bytes and rows', () => {
  const raw = { tasks: [], taskColumns: { keys: ['id'], values: [['a'], ['b']] } }
  expect(boardSizePayload('default', raw, 2)).toEqual({
    extraHub: false,
    bytes: JSON.stringify(raw).length,
    rows: 2
  })
})

it('a catch-up delta: rows patched, tasks gone, lists reloaded', () => {
  expect(
    boardDeltaPayload('extra', { taskIds: ['a', 'b', 'c'], tasks: [{}, {}], parts: ['tags'] })
  ).toEqual({ extraHub: true, rows: 2, gone: 1, lists: 1 })
})

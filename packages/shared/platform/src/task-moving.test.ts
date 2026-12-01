import { describe, expect, test } from 'vitest'
import { TASK_MOVING_COMPUTER, TASK_MOVING_HUB, taskMovingOf } from './task-moving'

/** A tRPC client error as it arrives: the formatter's `data` on it. */
const clientError = (appCode?: string) =>
  Object.assign(new Error('This task is being moved'), {
    data: { code: 'PRECONDITION_FAILED', ...(appCode ? { appCode } : {}) }
  })

describe('taskMovingOf', () => {
  test('where the task is going, from the refusal’s appCode', () => {
    expect(taskMovingOf(clientError(TASK_MOVING_HUB))).toBe('hub')
    expect(taskMovingOf(clientError(TASK_MOVING_COMPUTER))).toBe('computer')
  })

  test('null for any other error (an older hub sends no code)', () => {
    expect(taskMovingOf(clientError())).toBeNull()
    expect(taskMovingOf(clientError('ADMIN_ONLY'))).toBeNull()
    expect(taskMovingOf(new Error('boom'))).toBeNull()
    expect(taskMovingOf('boom')).toBeNull()
    expect(taskMovingOf(null)).toBeNull()
  })
})

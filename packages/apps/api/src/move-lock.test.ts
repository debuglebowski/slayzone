import { describe, expect, test } from 'vitest'
import { TASK_MOVING_COMPUTER, TASK_MOVING_HUB } from '@slayzone/platform/task-moving'
import { TaskMovingError } from './move-lock'

describe('TaskMovingError', () => {
  test('names where the task is going, as a stable code', () => {
    expect(new TaskMovingError(['t']).code).toBe(TASK_MOVING_HUB)
    expect(new TaskMovingError([], ['p']).code).toBe(TASK_MOVING_HUB)
    expect(new TaskMovingError(['t'], [], true).code).toBe(TASK_MOVING_COMPUTER)
    expect(new TaskMovingError([], ['p'], true).code).toBe(TASK_MOVING_COMPUTER)
  })
})

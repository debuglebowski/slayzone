// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { Automation } from '../shared'
import { TaskAutomationsCard } from './TaskAutomationsCard'

afterEach(cleanup)

const weeklyReview: Automation = {
  id: 'weekly',
  project_id: 'project',
  task_id: 'task',
  name: 'Weekly design review',
  description: null,
  enabled: true,
  trigger_config: {
    type: 'recurring',
    params: { mode: 'calendar', every: 1, unit: 'week', weekday: 1, time: '09:00' }
  },
  conditions: [
    { type: 'task_property', params: { field: 'status', operator: 'in', value: ['done'] } }
  ],
  actions: [{ type: 'set_task_status', params: { status: 'todo' } }],
  last_run_at: null,
  next_run_at: '2026-12-14T08:00:00.000Z',
  run_count: 0,
  catchup_on_start: true,
  sort_order: 0,
  created_at: '2026-12-07',
  updated_at: '2026-12-07'
}

function showCard(rule: Automation) {
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features: ['task-automations'] }),
      'automations.getByProject': () => [rule],
      'automations.onChanged': async function* () {},
      'tags.list': () => [],
      'tags.getForTask': () => [],
      'task.getByProject': () => [{ id: 'task', title: 'Linked task' }],
      'pty.agentsList': () => []
    }
  })
  render(<TaskAutomationsCard taskId="task" projectId="project" canEdit />, { wrapper })
}

test('separates the schedule, next run and status transition and collapses the section', async () => {
  showCard(weeklyReview)
  const rule = await screen.findByRole('button', { name: /Weekly design review/ })
  expect(within(rule).getByText('Every Monday at 09:00')).toBeTruthy()
  expect(rule.querySelector('time')?.dateTime).toBe(weeklyReview.next_run_at)
  expect(within(rule).getByText('Done')).toBeTruthy()
  expect(within(rule).getByText('Todo')).toBeTruthy()
  expect(rule.getAttribute('aria-haspopup')).toBe('dialog')

  const heading = screen.getByRole('button', { name: 'Automations' })
  fireEvent.click(heading)
  expect(heading.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('button', { name: /Weekly design review/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Add automation' }))
  expect(heading.getAttribute('aria-expanded')).toBe('true')
  expect(await screen.findByRole('dialog', { name: 'New Automation' })).toBeTruthy()
})

test('a status change with multiple allowed sources shows its destination and a paused rule hides its date', async () => {
  showCard({
    ...weeklyReview,
    enabled: false,
    conditions: [
      {
        type: 'task_property',
        params: { field: 'status', operator: 'in', value: ['done', 'review'] }
      }
    ]
  })
  const rule = await screen.findByRole('button', { name: /Weekly design review/ })
  expect(within(rule).getByText('Paused')).toBeTruthy()
  expect(within(rule).getByText('Set status to')).toBeTruthy()
  expect(within(rule).getByText('Todo')).toBeTruthy()
  expect(within(rule).queryByText('Done')).toBeNull()
  expect(rule.querySelector('time')).toBeNull()
})

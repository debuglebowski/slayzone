// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { AgentSchedule } from '@slayzone/terminal/client'
import { ComposerSchedules } from './ComposerSchedules'

const NOW = new Date(2026, 11, 20, 8, 41).getTime()

const schedule = (patch: Partial<AgentSchedule>): AgentSchedule => ({
  id: '0d171693',
  toolUseId: 'tu_1',
  cron: '13 9 21 12 *',
  schedule: '13 9 21 12 *',
  prompt: 'Check Google Admin',
  recurring: false,
  createdAt: NOW - 60_000,
  firstRunAt: new Date(2026, 11, 21, 9, 13).getTime(),
  expiresAt: null,
  lastRunAt: null,
  ...patch
})

describe('ComposerSchedules', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('renders nothing without a schedule', () => {
    const { container } = render(<ComposerSchedules schedules={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('collapsed: how many; open: each prompt, when it runs, when it last ran', () => {
    render(
      <ComposerSchedules
        schedules={[
          schedule({}),
          schedule({
            id: '1d3201b2',
            cron: '7 * * * *',
            schedule: 'Every hour at :07',
            prompt: 'check subtasks',
            recurring: true,
            firstRunAt: NOW - 30 * 60_000,
            lastRunAt: NOW - 34 * 60_000,
            expiresAt: NOW + 86_400_000
          })
        ]}
      />
    )
    const toggle = screen.getByRole('button', { name: '2 scheduled' })
    expect(screen.queryAllByTestId('composer-schedule')).toHaveLength(0)
    fireEvent.click(toggle)
    const rows = screen.getAllByTestId('composer-schedule')
    expect(rows.map((r) => r.firstElementChild?.textContent)).toEqual([
      'Check Google Admin',
      'check subtasks'
    ])
    expect(rows[0]!.textContent).toContain('Once · next')
    expect(rows[1]!.textContent).toContain('Every hour at :07 · next')
    expect(rows[1]!.textContent).toContain('ran 34 minutes ago')
  })

  it('a one-shot past its time waits for the agent', () => {
    render(<ComposerSchedules schedules={[schedule({ firstRunAt: NOW - 60_000 })]} />)
    fireEvent.click(screen.getByRole('button', { name: '1 scheduled' }))
    expect(screen.getByTestId('composer-schedule').textContent).toContain('waits for the agent')
  })

  it('a recurring one past its max age is not listed', () => {
    const { container } = render(
      <ComposerSchedules schedules={[schedule({ recurring: true, expiresAt: NOW - 1 })]} />
    )
    expect(container.innerHTML).toBe('')
  })
})

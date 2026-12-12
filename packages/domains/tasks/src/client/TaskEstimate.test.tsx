// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import {
  EstimateScalesProvider,
  EstimateTotal,
  TaskEstimateChip,
  estimateTotalOf,
  estimateScalesOf
} from './TaskEstimate'

afterEach(cleanup)

const project = (id: string, estimate_scale: Project['estimate_scale']): Project =>
  ({ id, estimate_scale }) as Project
const task = (project_id: string, estimate: number | null): Task =>
  ({ id: `${project_id}-${estimate}`, project_id, task_size_estimate: estimate }) as Task

const scales = estimateScalesOf([
  project('fib', 'fibonacci'),
  project('tee', 'tshirt'),
  project('off', null)
])

describe('estimateTotalOf', () => {
  it('sums the estimates of tasks whose project has estimates on', () => {
    expect(
      estimateTotalOf([task('fib', 3), task('fib', 5), task('tee', 8), task('fib', null)], scales)
    ).toBe(16)
  })

  it('counts nothing from a project with estimates off', () => {
    expect(estimateTotalOf([task('fib', 2), task('off', 8)], scales)).toBe(2)
  })

  it('is null when no task is on a project with estimates (no total shown)', () => {
    expect(estimateTotalOf([task('off', 3)], scales)).toBeNull()
    expect(estimateTotalOf([], scales)).toBeNull()
  })
})

describe('TaskEstimateChip', () => {
  it("shows the estimate on its project's scale", () => {
    render(
      <EstimateScalesProvider projects={[project('tee', 'tshirt')]}>
        <TaskEstimateChip task={task('tee', 5)} />
      </EstimateScalesProvider>
    )
    expect(screen.getByTestId('task-estimate').textContent).toBe('L')
  })

  it('shows nothing without an estimate or with estimates off', () => {
    const { container } = render(
      <EstimateScalesProvider projects={[project('fib', 'fibonacci'), project('off', null)]}>
        <TaskEstimateChip task={task('fib', null)} />
        <TaskEstimateChip task={task('off', 3)} />
      </EstimateScalesProvider>
    )
    expect(container.textContent).toBe('')
  })
})

describe('EstimateTotal', () => {
  it("shows a column's total", () => {
    render(
      <EstimateScalesProvider projects={[project('fib', 'fibonacci')]}>
        <EstimateTotal tasks={[task('fib', 3), task('fib', 5)]} />
      </EstimateScalesProvider>
    )
    expect(screen.getByTestId('estimate-total').textContent).toBe('8')
  })

  it('hides while no project of the board estimates', () => {
    const { container } = render(
      <EstimateScalesProvider projects={[project('off', null)]}>
        <EstimateTotal tasks={[task('off', 3)]} />
      </EstimateScalesProvider>
    )
    expect(container.textContent).toBe('')
  })
})

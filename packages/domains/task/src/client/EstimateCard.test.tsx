// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'

const updateSpy = vi.fn()

vi.mock('./trpc', () => ({
  useTRPC: () => ({ task: { update: { mutationOptions: () => ({}) } } })
}))
vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutateAsync: updateSpy })
}))
vi.mock('@slayzone/telemetry/client', () => ({
  useTrack: () => ({ trackTask: vi.fn() })
}))

type MockChildren = { children?: React.ReactNode }
vi.mock('@slayzone/ui', () => {
  const Passthrough = ({ children }: MockChildren) => <>{children}</>
  return {
    // The select's value and a hidden input to pick one.
    Select: ({
      children,
      value,
      onValueChange
    }: MockChildren & { value: string; onValueChange: (v: string) => void }) => (
      <div data-testid="estimate-select" data-value={value}>
        <input data-testid="estimate-pick" onChange={(e) => onValueChange(e.target.value)} />
        {children}
      </div>
    ),
    SelectContent: Passthrough,
    SelectItem: ({ children, value }: MockChildren & { value: string }) => (
      <div data-testid={`estimate-option-${value}`}>{children}</div>
    ),
    SelectTrigger: Passthrough,
    SelectValue: () => null
  }
})

const { EstimateCard } = await import('./EstimateCard')

const task = (estimate: number | null): Task =>
  ({ id: 't1', task_size_estimate: estimate }) as unknown as Task

afterEach(() => {
  cleanup()
  updateSpy.mockReset()
})

describe('EstimateCard', () => {
  it('renders nothing while the project has estimates off', () => {
    const { container } = render(<EstimateCard task={task(null)} scale={null} onUpdate={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })

  it("offers the project's scale and shows the current value", () => {
    render(<EstimateCard task={task(3)} scale="tshirt" onUpdate={vi.fn()} />)
    expect(screen.getByTestId('estimate-select').dataset.value).toBe('3')
    expect(screen.getByTestId('estimate-option-none').textContent).toBe('No estimate')
    expect(screen.getByTestId('estimate-option-1').textContent).toBe('XS')
    expect(screen.getByTestId('estimate-option-8').textContent).toBe('XL')
  })

  it('keeps a value from another scale selectable', () => {
    render(<EstimateCard task={task(16)} scale="linear" onUpdate={vi.fn()} />)
    expect(screen.getByTestId('estimate-option-16').textContent).toBe('16')
  })

  it('writes the picked estimate, and none clears it', async () => {
    const onUpdate = vi.fn()
    updateSpy.mockResolvedValue({ id: 't1', task_size_estimate: 5 })
    render(<EstimateCard task={task(null)} scale="fibonacci" onUpdate={onUpdate} />)
    expect(screen.getByTestId('estimate-select').dataset.value).toBe('none')
    fireEvent.change(screen.getByTestId('estimate-pick'), { target: { value: '5' } })
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith({ id: 't1', task_size_estimate: 5 }))
    expect(updateSpy).toHaveBeenCalledWith({ id: 't1', taskSizeEstimate: 5 })
    fireEvent.change(screen.getByTestId('estimate-pick'), { target: { value: 'none' } })
    await waitFor(() =>
      expect(updateSpy).toHaveBeenLastCalledWith({ id: 't1', taskSizeEstimate: null })
    )
  })
})

// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react'
import type { Project } from '@slayzone/projects-contracts'

const mockResolveColumns = vi.fn()

// Shared spy backing the projects.update mutation — retargets the old
// window.api.db.updateProject spy onto the tRPC mutation hook.
const updateProjectSpy = vi.fn()

vi.mock('@slayzone/workflow', () => ({
  resolveColumns: (...args: unknown[]) => mockResolveColumns(...args),
  isTerminalCategory: (category: string) => category === 'completed' || category === 'canceled'
}))

// tRPC tanstack layer: useTRPC returns proxy objects whose `mutationOptions`
// are inert; useMutation surfaces `updateProjectSpy` as `mutateAsync`.
vi.mock('./trpc', () => ({
  useTRPC: () => ({
    projects: { update: { mutationOptions: () => ({}) } }
  })
}))

vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutateAsync: updateProjectSpy })
}))

// Stand-in prop shapes: only what TasksGeneralTab actually passes to each
// primitive, so a changed call site fails here instead of silently drifting.
type MockChildren = { children?: React.ReactNode }
type MockSelectProps = MockChildren & {
  value?: string
  onValueChange: (value: string) => void
}

vi.mock('@slayzone/ui', () => {
  const Passthrough = ({ children }: MockChildren) => <>{children}</>
  return {
    Button: ({ children, ...props }: React.ComponentProps<'button'>) => (
      <button {...props}>{children}</button>
    ),
    Label: ({ children, ...props }: React.ComponentProps<'label'>) => (
      <label {...props}>{children}</label>
    ),
    Select: ({ children, value, onValueChange }: MockSelectProps) => (
      <div data-testid-select={value} data-value={value}>
        {/* Not type="hidden": React fires no onChange for one. */}
        <input data-select-value={value} onChange={(e) => onValueChange(e.target.value)} />
        {children}
      </div>
    ),
    SelectContent: Passthrough,
    SelectItem: ({ children, value }: MockChildren & { value: string }) => (
      <option value={value}>{children}</option>
    ),
    SelectTrigger: ({ children, ...props }: React.ComponentProps<'div'>) => (
      <div {...props}>{children}</div>
    ),
    SelectValue: () => null,
    Checkbox: ({
      checked,
      onCheckedChange,
      ...props
    }: {
      checked?: boolean
      onCheckedChange: (checked: boolean) => void
      id?: string
    }) => (
      <input
        type="checkbox"
        checked={!!checked}
        onChange={(e) => onCheckedChange(e.target.checked)}
        {...props}
      />
    )
  }
})

vi.mock('./project-settings-shared', () => ({
  SettingsTabIntro: ({
    title,
    description
  }: {
    title: React.ReactNode
    description?: React.ReactNode
  }) => (
    <div data-testid="settings-tab-intro">
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  )
}))

import { TasksGeneralTab } from './TasksGeneralTab'

const TEST_COLUMNS = [
  { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' as const },
  {
    id: 'in_progress',
    label: 'In Progress',
    color: 'yellow',
    position: 1,
    category: 'started' as const
  },
  { id: 'done', label: 'Done', color: 'green', position: 2, category: 'completed' as const }
]

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    name: 'Test Project',
    color: '#ff0000',
    auto_create_worktree_on_task_create: null,
    worktree_source_branch: null,
    worktree_copy_behavior: null,
    worktree_copy_paths: null,
    worktree_submodule_init: null,
    columns_config: TEST_COLUMNS,
    execution_context: null,
    selected_repo: null,
    task_automation_config: null,
    lock_config: null,
    dashboard_config: null,
    icon_letters: null,
    icon_image_path: null,
    owner_user_id: null,
    default_computer_id: null,
    placements: [],
    resolved_computer_id: null,
    group_id: null,
    starred: false,
    sort_order: 0,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    ...overrides
  }
}

beforeEach(() => {
  mockResolveColumns.mockReturnValue(TEST_COLUMNS)
  updateProjectSpy.mockReset()
  updateProjectSpy.mockResolvedValue(makeProject())
})

afterEach(cleanup)

describe('TasksGeneralTab', () => {
  it('renders two labeled select sections', () => {
    render(<TasksGeneralTab project={makeProject()} onUpdated={vi.fn()} />)
    expect(screen.getByText('When Agent starts working')).toBeDefined()
    expect(screen.getByText('When Agent becomes idle')).toBeDefined()
  })

  it('shows "Do nothing" as default option in both selects', () => {
    render(<TasksGeneralTab project={makeProject()} onUpdated={vi.fn()} />)
    const options = screen.getAllByText('Do nothing')
    expect(options.length).toBeGreaterThanOrEqual(2)
  })

  it('renders project statuses as select options', () => {
    render(<TasksGeneralTab project={makeProject()} onUpdated={vi.fn()} />)
    // Each status appears twice (once per select dropdown)
    expect(screen.getAllByText('Todo').length).toBe(2)
    expect(screen.getAllByText('In Progress').length).toBe(2)
    expect(screen.getAllByText('Done').length).toBe(2)
  })

  it('loads existing on_terminal_active from project', () => {
    const project = makeProject({
      task_automation_config: { on_terminal_active: 'in_progress', on_terminal_idle: null }
    })
    render(<TasksGeneralTab project={project} onUpdated={vi.fn()} />)
    const selects = document.querySelectorAll('[data-value]')
    const values = Array.from(selects).map((el) => el.getAttribute('data-value'))
    expect(values).toContain('in_progress')
  })

  it('loads existing on_terminal_idle from project', () => {
    const project = makeProject({
      task_automation_config: { on_terminal_active: null, on_terminal_idle: 'done' }
    })
    render(<TasksGeneralTab project={project} onUpdated={vi.fn()} />)
    const selects = document.querySelectorAll('[data-value]')
    const values = Array.from(selects).map((el) => el.getAttribute('data-value'))
    expect(values).toContain('done')
  })

  it('calls updateProject with correct config on save', async () => {
    const project = makeProject({
      task_automation_config: { on_terminal_active: 'in_progress', on_terminal_idle: 'done' }
    })
    const onUpdated = vi.fn()
    render(<TasksGeneralTab project={project} onUpdated={onUpdated} />)

    await act(async () => {
      fireEvent.submit(screen.getByRole('button', { name: /save/i }).closest('form')!)
    })

    expect(updateProjectSpy).toHaveBeenCalledWith({
      id: 'proj-1',
      taskAutomationConfig: { on_terminal_active: 'in_progress', on_terminal_idle: 'done' },
      estimateScale: null
    })
  })

  it('sends null taskAutomationConfig when both set to "none"', async () => {
    const project = makeProject() // no config → both default to "none"
    render(<TasksGeneralTab project={project} onUpdated={vi.fn()} />)

    await act(async () => {
      fireEvent.submit(screen.getByRole('button', { name: /save/i }).closest('form')!)
    })

    expect(updateProjectSpy).toHaveBeenCalledWith({
      id: 'proj-1',
      taskAutomationConfig: null,
      estimateScale: null
    })
  })

  it('calls onUpdated with returned project after save', async () => {
    const returned = makeProject({ name: 'Updated' })
    updateProjectSpy.mockResolvedValue(returned)
    const onUpdated = vi.fn()
    render(<TasksGeneralTab project={makeProject()} onUpdated={onUpdated} />)

    await act(async () => {
      fireEvent.submit(screen.getByRole('button', { name: /save/i }).closest('form')!)
    })

    expect(onUpdated).toHaveBeenCalledWith(returned)
  })

  it('resets selects when project prop changes', () => {
    const proj1 = makeProject({
      id: 'proj-1',
      task_automation_config: { on_terminal_active: 'in_progress', on_terminal_idle: null }
    })
    const proj2 = makeProject({
      id: 'proj-2',
      task_automation_config: { on_terminal_active: null, on_terminal_idle: 'done' }
    })

    const { rerender } = render(<TasksGeneralTab project={proj1} onUpdated={vi.fn()} />)
    let selects = document.querySelectorAll('[data-value]')
    let values = Array.from(selects).map((el) => el.getAttribute('data-value'))
    expect(values).toContain('in_progress')

    rerender(<TasksGeneralTab project={proj2} onUpdated={vi.fn()} />)
    selects = document.querySelectorAll('[data-value]')
    values = Array.from(selects).map((el) => el.getAttribute('data-value'))
    expect(values).toContain('done')
    expect(values).not.toContain('in_progress')
  })

  describe('Move from', () => {
    const FULL = [
      { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' as const },
      {
        id: 'in_progress',
        label: 'In Progress',
        color: 'yellow',
        position: 1,
        category: 'started' as const
      },
      { id: 'review', label: 'Review', color: 'purple', position: 2, category: 'started' as const },
      { id: 'done', label: 'Done', color: 'green', position: 3, category: 'completed' as const },
      {
        id: 'canceled',
        label: 'Canceled',
        color: 'slate',
        position: 4,
        category: 'canceled' as const
      }
    ]
    const ON = { on_terminal_active: 'in_progress', on_terminal_idle: null }
    const box = (id: string) =>
      document.querySelector<HTMLInputElement>(`[data-testid="move-from-${id}"]`)
    const save = async () =>
      act(async () => {
        fireEvent.submit(screen.getByRole('button', { name: /save/i }).closest('form')!)
      })

    beforeEach(() => mockResolveColumns.mockReturnValue(FULL))

    it('lists every column but Done, Canceled and the target, all on by default', () => {
      render(
        <TasksGeneralTab
          project={makeProject({ task_automation_config: ON })}
          onUpdated={vi.fn()}
        />
      )
      expect(screen.getByText('Move from')).toBeDefined()
      expect(box('todo')?.checked).toBe(true)
      expect(box('review')?.checked).toBe(true)
      expect(box('in_progress')).toBeNull()
      expect(box('done')).toBeNull()
      expect(box('canceled')).toBeNull()
    })

    it('not shown on "Do nothing"', () => {
      render(<TasksGeneralTab project={makeProject()} onUpdated={vi.fn()} />)
      expect(screen.queryByText('Move from')).toBeNull()
    })

    it('all on saves no list (new columns count too); one off saves the rest', async () => {
      render(
        <TasksGeneralTab
          project={makeProject({ task_automation_config: ON })}
          onUpdated={vi.fn()}
        />
      )
      await save()
      expect(updateProjectSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ taskAutomationConfig: ON })
      )
      fireEvent.click(box('review')!)
      await save()
      expect(updateProjectSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ taskAutomationConfig: { ...ON, move_from: ['todo'] } })
      )
    })

    it("loads the project's list", () => {
      render(
        <TasksGeneralTab
          project={makeProject({ task_automation_config: { ...ON, move_from: ['review'] } })}
          onUpdated={vi.fn()}
        />
      )
      expect(box('todo')?.checked).toBe(false)
      expect(box('review')?.checked).toBe(true)
    })
  })

  describe('estimates', () => {
    const estimateSelect = () => document.getElementById('estimate-scale')!.parentElement!

    it('offers every scale, off by default', () => {
      render(<TasksGeneralTab project={makeProject()} onUpdated={vi.fn()} />)
      expect(estimateSelect().getAttribute('data-value')).toBe('off')
      expect(screen.getByText('Off')).toBeDefined()
      expect(screen.getByText('Fibonacci (1, 2, 3, 5, 8)')).toBeDefined()
      expect(screen.getByText('T-shirt (XS, S, M, L, XL)')).toBeDefined()
    })

    it("loads the project's scale", () => {
      render(
        <TasksGeneralTab
          project={makeProject({ estimate_scale: 'fibonacci' })}
          onUpdated={vi.fn()}
        />
      )
      expect(estimateSelect().getAttribute('data-value')).toBe('fibonacci')
    })

    it('saves the picked scale (off saves null, above)', async () => {
      render(<TasksGeneralTab project={makeProject()} onUpdated={vi.fn()} />)
      fireEvent.change(estimateSelect().querySelector('input')!, { target: { value: 'tshirt' } })
      await act(async () => {
        fireEvent.submit(screen.getByRole('button', { name: /save/i }).closest('form')!)
      })
      expect(updateProjectSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'proj-1', estimateScale: 'tshirt' })
      )
    })
  })
})

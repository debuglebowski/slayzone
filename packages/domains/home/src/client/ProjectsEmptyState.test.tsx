// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const openCreateProject = vi.fn()
vi.mock('@slayzone/projects', () => ({
  openCreateProject: (...args: unknown[]) => openCreateProject(...args)
}))

import { ProjectsEmptyState } from './ProjectsEmptyState'

afterEach(() => {
  cleanup()
  openCreateProject.mockReset()
})

describe('ProjectsEmptyState', () => {
  it('invites the first project', () => {
    render(<ProjectsEmptyState />)
    expect(screen.getByRole('heading', { name: 'Create your first project' })).toBeTruthy()
  })

  it('Create project opens the Create Project dialog from scratch on the default hub', () => {
    render(<ProjectsEmptyState />)
    fireEvent.click(screen.getByRole('button', { name: /Create project/ }))
    expect(openCreateProject).toHaveBeenCalledWith(null, { startMode: 'scratch' })
  })

  it('each sync option opens the dialog on that start mode', () => {
    render(<ProjectsEmptyState />)
    fireEvent.click(screen.getByRole('button', { name: /GitHub Projects/ }))
    expect(openCreateProject).toHaveBeenLastCalledWith(null, { startMode: 'github' })
    fireEvent.click(screen.getByRole('button', { name: /Linear/ }))
    expect(openCreateProject).toHaveBeenLastCalledWith(null, { startMode: 'linear' })
  })
})

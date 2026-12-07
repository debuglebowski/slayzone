// @vitest-environment jsdom
/**
 * A Triage block: new tasks in triage (newest first, at most `limit`, then "N more")
 * or one row with the count; clicks open the Triage view.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newBlock, useTabStore, type TriageBlockConfig } from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../types'

const openTriageView = vi.fn()
vi.mock('@slayzone/tasks/triage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@slayzone/tasks/triage')>()
  return { ...actual, openTriageView: (id?: string) => openTriageView(id) }
})

import { TriageBlock } from './TriageBlock'

const task = (id: string, project_id: string, created_at: string, status = 'inbox') => ({
  id,
  project_id,
  title: `Task ${id}`,
  status,
  created_at,
  archived_at: null,
  snoozed_until: null,
  is_temporary: false
})

const ctx = {
  projects: [
    { id: 'p1', name: 'Alpha', color: '#f00' },
    { id: 'p2', name: 'Beta', color: '#00f' }
  ],
  tasks: [
    task('a', 'p1', '2026-12-01 10:00:00'),
    task('b', 'p2', '2026-12-03 10:00:00'),
    task('c', 'p1', '2026-12-02 10:00:00'),
    task('done', 'p1', '2026-12-04 10:00:00', 'done')
  ],
  columnsByProjectId: new Map()
} as unknown as SidebarViewContext

const host = { spaceId: 'today', preview: false }
const block = (config: Partial<TriageBlockConfig> = {}) => newBlock('triage', { config })
const rows = () => screen.queryAllByTestId('sidebar-triage-row')

beforeEach(() => {
  useTabStore.setState(useTabStore.getInitialState())
  openTriageView.mockReset()
})
afterEach(cleanup)

describe('TriageBlock', () => {
  it('lists triage tasks newest first; a row opens the view at it', () => {
    render(<TriageBlock block={block()} host={host} ctx={ctx} />)
    expect(screen.getByTestId('space-block-title').textContent).toBe('Triage · 3')
    expect(rows().map((r) => r.getAttribute('data-task-id'))).toEqual(['b', 'c', 'a'])
    fireEvent.click(rows()[0])
    expect(openTriageView).toHaveBeenCalledWith('b')
  })

  it('at most `limit` rows, then "N more"', () => {
    render(<TriageBlock block={block({ limit: 2 })} host={host} ctx={ctx} />)
    expect(rows()).toHaveLength(2)
    fireEvent.click(screen.getByTestId('sidebar-triage-more'))
    expect(openTriageView).toHaveBeenCalledWith(undefined)
  })

  it('only its projects', () => {
    render(<TriageBlock block={block({ projectIds: ['p2'] })} host={host} ctx={ctx} />)
    expect(rows().map((r) => r.getAttribute('data-task-id'))).toEqual(['b'])
  })

  it('one row: the count, opening the view', () => {
    render(<TriageBlock block={block({ style: 'row' })} host={host} ctx={ctx} />)
    expect(screen.getByTestId('sidebar-triage-count').textContent).toBe('3')
    fireEvent.click(screen.getByTestId('sidebar-triage-open'))
    expect(openTriageView).toHaveBeenCalledWith(undefined)
  })
})

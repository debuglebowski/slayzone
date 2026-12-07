import { describe, expect, it } from 'vitest'
import { viewPresetLayout } from '@slayzone/task-contracts'
import { newViewFrom, parseView, VIEW_TEMPLATES } from './views'
import { viewBadgeCount } from './view-tasks'
import { blockTitle, newBlock, parseBlock, SPACE_BLOCK_TYPES } from './spaces'

describe('the Triage view', () => {
  it('is a template: one Triage panel, counted and notified by new triage tasks', () => {
    expect(VIEW_TEMPLATES).toContain('triage')
    const view = newViewFrom([], 'triage')
    expect(view).toMatchObject({
      name: 'Triage',
      icon: 'inbox',
      badge: 'triage',
      notify: 'triage',
      preset: 'triage',
      projectIds: []
    })
    const layout = viewPresetLayout(view.preset)
    expect(Object.values(layout.instances).map((i) => i.kind)).toEqual(['triage'])
  })

  it('keeps its badge and notify when saved', () => {
    const saved = JSON.parse(JSON.stringify(newViewFrom([], 'triage')))
    expect(parseView(saved)).toMatchObject({ badge: 'triage', notify: 'triage', preset: 'triage' })
  })

  it('its badge counts the triage tasks it is given', () => {
    const view = { projectIds: [], taskFilters: [], badge: 'triage' as const }
    expect(viewBadgeCount(view, new Map(), [], 0, 4)).toBe(4)
  })
})

describe('the Triage space block', () => {
  it('is a block type with defaults', () => {
    expect(SPACE_BLOCK_TYPES).toContain('triage')
    const block = newBlock('triage')
    expect(block.config).toEqual({ style: 'list', projectIds: null, limit: 5 })
    expect(blockTitle(block)).toBe('Triage')
  })

  it('reads a saved block, checked', () => {
    const block = parseBlock({
      id: 'b',
      type: 'triage',
      config: { style: 'row', projectIds: ['p1', 7], limit: 500 }
    })
    expect(block?.type === 'triage' && block.config).toEqual({
      style: 'row',
      projectIds: ['p1'],
      limit: 50
    })
  })
})

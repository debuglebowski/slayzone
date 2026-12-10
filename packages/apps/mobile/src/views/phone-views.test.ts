/**
 * The user's views as the phone reads them from the saved `viewState`: desktop's own
 * parser (through the DOM-free `@slayzone/tabs-state/views` subpath — the tab store and
 * the desktop UI kit never load), plus the phone's fields with their defaults.
 */
import { hubEntryOf } from '../hub-session'
import {
  type HubViewState,
  hasSavedViews,
  parsePhoneViews,
  pickViewsHub,
  VIEW_ICON_GLYPHS,
  VIEW_TASK_FILTER_LABELS,
  viewsOnPhone
} from './phone-views'
import { VIEW_TASK_FILTERS } from '@slayzone/tabs-state/views'

jest.mock('@slayzone/ui', () => {
  throw new Error('@slayzone/ui (desktop UI kit) loaded')
})
jest.mock('zustand', () => {
  throw new Error('zustand (the desktop tab store) loaded')
})
jest.mock('@slayzone/transport/client', () => {
  throw new Error('@slayzone/transport/client (the tRPC runtime) loaded by pure logic')
})

const saved = (views: unknown): string => JSON.stringify({ tabs: [], views })

describe('parsePhoneViews', () => {
  it('reads each view with its phone settings, in desktop’s order', () => {
    const views = parsePhoneViews(
      saved([
        {
          id: 'v1',
          name: 'Needs me',
          icon: 'inbox',
          projectIds: [],
          preset: 'inbox',
          layout: null,
          taskFilters: ['needs', 'bugs'],
          badge: 'all',
          notify: 'asks',
          phone: true
        },
        {
          id: 'v2',
          name: 'Fleet',
          icon: 'grid',
          projectIds: ['p1', 'p2'],
          preset: 'blank',
          phone: false
        }
      ])
    )
    expect(views).toEqual([
      {
        id: 'v1',
        name: 'Needs me',
        icon: 'inbox',
        projectIds: [],
        taskFilters: ['needs', 'bugs'],
        badge: 'all',
        phone: true
      },
      {
        id: 'v2',
        name: 'Fleet',
        icon: 'grid',
        projectIds: ['p1', 'p2'],
        taskFilters: [],
        badge: 'needs',
        phone: false
      }
    ])
  })

  it('reads a view saved before multi-select: its one project and its Show', () => {
    const [view] = parsePhoneViews(saved([{ id: 'v', name: 'Old', scope: 'p1', show: 'review' }]))
    expect([view.projectIds, view.taskFilters]).toEqual([['p1'], ['review']])
  })

  it('shows a view on the phone unless it is hidden (an older desktop saves no setting)', () => {
    const views = parsePhoneViews(
      saved([
        { id: 'old', name: 'Old' },
        { id: 'odd', name: 'Odd', phone: 'nope', show: 'later', badge: 7 }
      ])
    )
    expect(views.map((v) => [v.id, v.phone, v.taskFilters, v.badge])).toEqual([
      ['old', true, [], 'needs'],
      ['odd', true, [], 'needs']
    ])
  })

  it('counts what needs you for a badge saved as questions (before asks were removed)', () => {
    const views = parsePhoneViews(
      saved([
        { id: 'q', name: 'Questions', badge: 'asks' },
        { id: 'n', name: 'Needs', badge: 'needs' }
      ])
    )
    expect(views.map((v) => v.badge)).toEqual(['needs', 'needs'])
  })

  it('counts nothing for a Pull requests or Triage badge (desktop-only counts)', () => {
    const views = parsePhoneViews(
      saved([
        { id: 'prs', name: 'Reviews', badge: 'prs' },
        { id: 'triage', name: 'Triage', badge: 'triage' }
      ])
    )
    expect(views.map((v) => v.badge)).toEqual(['off', 'off'])
  })

  it('gives desktop’s default views when none were ever saved, all on the phone', () => {
    for (const value of [null, undefined, '', JSON.stringify({ tabs: [] })]) {
      const views = parsePhoneViews(value)
      // Needs me shows what needs you; Overview everything (desktop's defaults).
      expect(views.map((v) => [v.name, v.phone, v.taskFilters])).toEqual([
        ['Needs me', true, ['needs']],
        ['Overview', true, []]
      ])
    }
  })

  it('reads unreadable text as never saved, like desktop', () => {
    expect(parsePhoneViews('{not json').map((v) => v.name)).toEqual(['Needs me', 'Overview'])
  })

  it('keeps an empty list empty: the user deleted every view', () => {
    expect(parsePhoneViews(saved([]))).toEqual([])
  })

  it('drops unreadable and repeated views, as desktop does', () => {
    const views = parsePhoneViews(
      saved([{ id: 'a', name: 'A', phone: false }, { name: 'no id' }, { id: 'a', name: 'Again' }])
    )
    expect(views.map((v) => [v.id, v.name, v.phone])).toEqual([['a', 'A', false]])
  })
})

describe('viewsOnPhone', () => {
  it('keeps the views marked Show, in order', () => {
    const views = parsePhoneViews(
      saved([
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B', phone: false },
        { id: 'c', name: 'C', phone: true }
      ])
    )
    expect(viewsOnPhone(views).map((v) => v.id)).toEqual(['a', 'c'])
  })
})

it('has a label for every task filter and a glyph for every icon', () => {
  for (const f of VIEW_TASK_FILTERS) expect(VIEW_TASK_FILTER_LABELS[f]).toBeTruthy()
  for (const glyph of Object.values(VIEW_ICON_GLYPHS)) expect(glyph).toBeTruthy()
})

describe('pickViewsHub: the hub whose views the phone shows', () => {
  const first = hubEntryOf('first.example')
  const second = hubEntryOf('second.example')
  const third = hubEntryOf('third.example')
  const withViews = saved([{ id: 'v', name: 'V' }])
  const state = (hub: HubViewState['hub'], fields: Partial<HubViewState> = {}): HubViewState => {
    const value = fields.value
    return { hub, value, saved: hasSavedViews(value), error: null, ...fields }
  }

  it('waits for the first signed-in hub', () => {
    expect(pickViewsHub([state(first), state(second, { value: withViews })])).toEqual({
      kind: 'loading',
      hub: first
    })
  })

  it('reads the first hub’s views when it holds some', () => {
    expect(
      pickViewsHub([state(first, { value: withViews }), state(second, { value: withViews })])
    ).toEqual({ kind: 'read', hub: first, value: withViews })
  })

  it('else the first other hub that answered with views, in sign-in order', () => {
    expect(
      pickViewsHub([
        state(first, { value: JSON.stringify({ tabs: [] }) }),
        state(second),
        state(third, { value: withViews })
      ])
    ).toEqual({ kind: 'read', hub: third, value: withViews })
    expect(
      pickViewsHub([
        state(first, { value: null, error: 'down' }),
        state(second, { value: withViews })
      ])
    ).toEqual({ kind: 'read', hub: second, value: withViews })
  })

  it('else desktop’s default views from the first hub, or why it failed', () => {
    expect(pickViewsHub([state(first, { value: null }), state(second, { value: null })])).toEqual({
      kind: 'read',
      hub: first,
      value: null
    })
    expect(pickViewsHub([state(first, { error: 'hub said no' })])).toEqual({
      kind: 'failed',
      hub: first,
      message: 'hub said no'
    })
    expect(pickViewsHub([])).toBeNull()
  })

  it('counts only a saved list of views as views (not an older app’s tabs, not bad text)', () => {
    expect(hasSavedViews(withViews)).toBe(true)
    expect(hasSavedViews(saved([]))).toBe(true)
    expect(hasSavedViews(JSON.stringify({ tabs: [] }))).toBe(false)
    expect(hasSavedViews('{nope')).toBe(false)
    expect(hasSavedViews(null)).toBe(false)
  })
})

import { EMPTY_TERMINAL_STATE } from '@slayzone/terminal/terminal-state'
import { boardOf, feedOf, homeHub, projectOf, taskOf, workHub } from '../hubs/testing'
import type { PhoneView } from './phone-views'
import { openHubTasks, phoneBadgeCount, tasksForView, viewCount } from './view-tasks'

const phoneView = (fields: Partial<PhoneView> = {}): PhoneView => ({
  id: 'v',
  name: 'V',
  icon: 'inbox',
  projectIds: [],
  taskFilters: [],
  badge: 'needs',
  phone: true,
  ...fields
})

/** Same task id on two hubs: home's blocked on the user, work's stopped and seen. */
const feeds = () => [
  feedOf(
    homeHub,
    boardOf({
      projects: [projectOf('p')],
      tasks: [taskOf('a'), taskOf('b', { archived_at: 'x' })]
    }),
    {
      agents: {
        state: {
          ...EMPTY_TERMINAL_STATE,
          byId: { 'a:a': 'running', 'b:b': 'idle' },
          waitingById: { 'a:a': { awaitingUser: true } }
        },
        loaded: true,
        error: null
      }
    }
  ),
  feedOf(
    workHub,
    boardOf({ projects: [projectOf('q')], tasks: [taskOf('a', { project_id: 'q' })] }),
    {
      agents: {
        state: { ...EMPTY_TERMINAL_STATE, byId: { 'a:a': 'idle' } },
        loaded: true,
        error: null
      }
    }
  )
]

describe('view tasks', () => {
  it('lists open tasks only, keyed by hub and task', () => {
    const rows = openHubTasks(feeds())
    expect(rows.map((r) => [r.hubId, r.task.id, r.group, r.blocked])).toEqual([
      [homeHub.id, 'a', 'needs-you', true],
      [workHub.id, 'a', 'idle', false]
    ])
  })

  it('Needs me is the agent group, nothing else', () => {
    const rows = openHubTasks(feeds())
    expect(tasksForView(phoneView({ taskFilters: ['needs'] }), rows).map((r) => r.hubId)).toEqual([
      homeHub.id
    ])
  })

  it('counts by the badge: Needs you, all open tasks, or none', () => {
    const rows = openHubTasks(feeds())
    expect(viewCount(phoneView(), rows)).toBe(1)
    expect(viewCount(phoneView({ badge: 'all' }), rows)).toBe(2)
    expect(viewCount(phoneView({ badge: 'off' }), rows)).toBeNull()
  })

  it('the tab badge: each task in Needs you once, over the views on the phone counted', () => {
    const rows = openHubTasks(feeds())
    const views = [
      phoneView({ id: '1' }),
      phoneView({ id: '2', badge: 'all' }),
      phoneView({ id: '3', badge: 'off' }),
      phoneView({ id: '4', phone: false })
    ]
    expect(phoneBadgeCount(views, rows)).toBe(1)
    expect(phoneBadgeCount([views[2], views[3]], rows)).toBe(0)
  })
})

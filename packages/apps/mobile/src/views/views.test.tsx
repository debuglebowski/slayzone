/**
 * The Views tab through its real data layer: `PhoneViewsProvider` reading the views
 * from the primary hub's `viewState`, each hub an in-memory tRPC backend behind a
 * stand-in for `HubScope` (`createFakeHubs`) — so a read that went to the wrong hub
 * shows in that hub's calls. A view's tasks come from the boards and agents
 * `useHubFeeds` hands out.
 */
import { act, render, screen, userEvent, within } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { EMPTY_TERMINAL_STATE } from '@slayzone/terminal/terminal-state'
import type { HubFeed } from '../hub-board'
import {
  boardOf,
  createFakeHubs,
  feedOf,
  homeHub,
  projectOf,
  taskOf,
  workHub
} from '../hubs/testing'
import { PhoneViewsProvider } from './PhoneViewsProvider'
import { ViewScreen } from './ViewScreen'
import { ViewsScreen } from './ViewsScreen'

const mockHubs = createFakeHubs()
jest.mock('@slayzone/transport/client', () => ({
  ...jest.requireActual('@slayzone/transport/client'),
  HubScope: (props: { hubId: string; fallback?: ReactNode; children: ReactNode }) =>
    mockHubs.HubScope(props)
}))
const mockFeeds = { list: [] as HubFeed[], retry: jest.fn() }
jest.mock('../hub-connections', () => ({
  useHubFeeds: () => ({
    feeds: mockFeeds.list,
    retry: mockFeeds.retry,
    clientFor: () => {
      throw new Error('the Views tab writes nothing')
    }
  })
}))

// ---- fixtures ------------------------------------------------------------------------

const view = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  name: id,
  icon: 'inbox',
  projectIds: [],
  preset: 'inbox',
  layout: null,
  ...fields
})
const viewState = (views: unknown[]) => JSON.stringify({ tabs: [], views })

/**
 * Home (signed in first): project "Site" with h1 (Review, its agent running), h2 (tagged
 * bug, no agent), h3 (its agent stopped, not acknowledged: Needs you) and h4 (done).
 */
const homeFeed = () => {
  const board = boardOf({
    projects: [projectOf('site', { name: 'Site' })],
    tasks: [
      taskOf('h1', { project_id: 'site', title: 'Snapshot tests', status: 'review' }),
      taskOf('h2', { project_id: 'site', title: 'Login bug', status: 'todo' }),
      taskOf('h3', {
        project_id: 'site',
        title: 'Release notes',
        status: 'in_progress',
        acknowledged: false
      } as never),
      taskOf('h4', { project_id: 'site', title: 'Shipped', status: 'done' })
    ]
  })
  board.tags = [{ id: 'bug', name: 'bug' }] as never
  board.taskTags = { h2: ['bug'] }
  return feedOf(homeHub, board, {
    agents: {
      state: { ...EMPTY_TERMINAL_STATE, byId: { 'h1:h1': 'running', 'h3:h3': 'idle' } },
      loaded: true,
      error: null
    }
  })
}
/** Work: project "API" with w1, its agent blocked on a question (Needs you). */
const workFeed = () =>
  feedOf(
    workHub,
    boardOf({
      projects: [projectOf('api', { name: 'API' })],
      tasks: [taskOf('w1', { project_id: 'api', title: 'SDK bump' })]
    }),
    {
      agents: {
        state: {
          ...EMPTY_TERMINAL_STATE,
          byId: { 'w1:w1': 'running' },
          waitingById: { 'w1:w1': { awaitingUser: true } }
        },
        loaded: true,
        error: null
      }
    }
  )

interface Hub {
  viewState: string | null
  viewStateError?: string
}

interface Served {
  settings: unknown[]
  emit: (path: string, event: unknown) => void
}

function serve(hubId: string, hub: Hub): Served {
  const served: Served = { settings: [], emit: () => undefined }
  const listeners = new Map<string, Set<(e: unknown) => void>>()
  const listen = (path: string) => (_input: unknown, emit: (e: unknown) => void) => {
    const set = listeners.get(path) ?? new Set()
    listeners.set(path, set)
    set.add(emit)
    return () => set.delete(emit)
  }
  served.emit = (path, event) => {
    for (const emit of listeners.get(path) ?? []) emit(event)
  }
  mockHubs.serve(hubId, {
    procedures: {
      'settings.get': (input: unknown) => {
        served.settings.push(input)
        if (hub.viewStateError) throw new Error(hub.viewStateError)
        return hub.viewState
      }
    },
    subscriptions: {
      'notify.onSettingsChanged': listen('notify.onSettingsChanged')
    }
  })
  return served
}

/** Loads and React Query's batched notifications (a 0 ms timer) delivered. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0))
  })

beforeEach(() => {
  mockFeeds.list = [homeFeed(), workFeed()]
  mockFeeds.retry.mockReset()
})

// ---- the list ------------------------------------------------------------------------

describe('Views: the list', () => {
  const onOpen = jest.fn()
  const renderList = () =>
    render(
      <PhoneViewsProvider>
        <ViewsScreen onOpen={onOpen} />
      </PhoneViewsProvider>
    )

  it('lists the views marked On the phone, the first signed-in hub’s when it has views', async () => {
    const home = serve(homeHub.id, {
      viewState: viewState([
        view('Everything'),
        view('Hidden', { phone: false }),
        view('API bugs', { projectIds: ['api'], taskFilters: ['bugs'], icon: 'bug' }),
        view('All tasks', { badge: 'all' }),
        view('Quiet', { badge: 'off' })
      ])
    })
    const work = serve(workHub.id, { viewState: viewState([view('Work’s own')]) })
    await renderList()

    expect(await screen.findByText('Everything')).toBeOnTheScreen()
    expect(screen.getByText('API bugs')).toBeOnTheScreen()
    expect(screen.getByText('Quiet')).toBeOnTheScreen()
    expect(screen.queryByText('Hidden')).toBeNull()
    expect(screen.queryByText('Work’s own')).toBeNull()
    expect(screen.getByText(`From ${homeHub.label}`)).toBeOnTheScreen()
    // The views are one hub's record, never merged: work's are read, not shown.
    expect(home.settings).toEqual([{ key: 'viewState' }])
    expect(work.settings).toEqual([{ key: 'viewState' }])

    await settle()
    // Every hub's tasks in Needs you (h3, w1); API's bugs (none: w1 has no bug tag);
    // all open tasks (not the done h4); no badge.
    expect(screen.getByTestId('view-Everything')).toHaveAccessibleName(
      'Everything, All projects, 2'
    )
    expect(within(screen.getByTestId('view-Everything')).getByText('2')).toBeOnTheScreen()
    expect(screen.getByTestId('view-API bugs')).toHaveAccessibleName('API bugs, API · Bugs')
    expect(screen.getByTestId('view-All tasks')).toHaveAccessibleName('All tasks, All projects, 4')
    expect(within(screen.getByTestId('view-Quiet')).queryByTestId('count-badge')).toBeNull()

    await userEvent.setup().press(screen.getByText('API bugs'))
    expect(onOpen).toHaveBeenCalledWith('API bugs')
  })

  it('counts what needs you for a view saved with a questions badge', async () => {
    serve(homeHub.id, { viewState: viewState([view('Old', { badge: 'asks' })]) })
    serve(workHub.id, { viewState: null })
    await renderList()
    expect(await screen.findByText('Old')).toBeOnTheScreen()
    await settle()
    expect(screen.getByTestId('view-Old')).toHaveAccessibleName('Old, All projects, 2')
  })

  it('shows the next hub’s views when the first signed-in hub holds none', async () => {
    serve(homeHub.id, { viewState: JSON.stringify({ tabs: [] }) })
    serve(workHub.id, { viewState: viewState([view('Work’s own')]) })
    await renderList()
    expect(await screen.findByText('Work’s own')).toBeOnTheScreen()
    expect(screen.getByText(`From ${workHub.label}`)).toBeOnTheScreen()
    expect(screen.queryByText('Needs me')).toBeNull()
  })

  it('follows the views when they change on the desktop', async () => {
    const homeHubState: Hub = { viewState: viewState([view('One')]) }
    const home = serve(homeHub.id, homeHubState)
    serve(workHub.id, { viewState: null })
    await renderList()
    expect(await screen.findByText('One')).toBeOnTheScreen()

    // Another setting changed: not re-read.
    await act(async () => home.emit('notify.onSettingsChanged', { keys: ['app_theme_id'] }))
    await settle()
    expect(home.settings).toHaveLength(1)

    homeHubState.viewState = viewState([view('One', { phone: false }), view('Two')])
    await act(async () => home.emit('notify.onSettingsChanged', { keys: ['viewState'] }))
    expect(await screen.findByText('Two')).toBeOnTheScreen()
    expect(screen.queryByText('One')).toBeNull()
  })

  it('shows desktop’s default views when none were ever saved', async () => {
    serve(homeHub.id, { viewState: null })
    serve(workHub.id, { viewState: null })
    await renderList()
    expect(await screen.findByText('Needs me')).toBeOnTheScreen()
    expect(screen.getByText('Overview')).toBeOnTheScreen()
  })

  it('says so when no view is on the phone', async () => {
    serve(homeHub.id, { viewState: viewState([view('Hidden', { phone: false })]) })
    serve(workHub.id, { viewState: null })
    await renderList()
    expect(await screen.findByText('No views on this phone')).toBeOnTheScreen()
  })

  it('says why the views can’t be read, and retries that hub', async () => {
    serve(homeHub.id, { viewState: null, viewStateError: 'hub said no' })
    serve(workHub.id, { viewState: null })
    await renderList()
    expect(await screen.findByText('Couldn’t load your views. hub said no')).toBeOnTheScreen()
    await userEvent.setup().press(screen.getByText('Retry'))
    expect(mockFeeds.retry).toHaveBeenCalledWith(homeHub.id)
  })

  it('says when a hub’s tasks can’t be read', async () => {
    mockFeeds.list = [
      homeFeed(),
      {
        ...workFeed(),
        board: { data: undefined, pending: false, error: 'offline', refreshing: false }
      }
    ]
    serve(homeHub.id, { viewState: viewState([view('Everything')]) })
    serve(workHub.id, { viewState: null })
    await renderList()
    expect(
      await screen.findByText(`Couldn’t load the tasks of ${workHub.label}. offline`)
    ).toBeOnTheScreen()
  })
})

// ---- one view ------------------------------------------------------------------------

describe('Views: one view, its tasks', () => {
  const onOpenTask = jest.fn()
  const renderView = async (viewId: string) => {
    await render(
      <PhoneViewsProvider>
        <ViewScreen viewId={viewId} onBack={() => undefined} onOpenTask={onOpenTask} />
      </PhoneViewsProvider>
    )
    await settle()
  }
  const VIEWS = viewState([
    view('All'),
    view('Bugs', { taskFilters: ['bugs'] }),
    view('API', { projectIds: ['api'] }),
    view('Needs me', { taskFilters: ['needs'] }),
    view('Review or running', { taskFilters: ['review', 'running'] })
  ])
  const titles = () => screen.queryAllByTestId(/^view-task-/).map((el) => el.props.testID)

  beforeEach(() => {
    onOpenTask.mockReset()
    serve(homeHub.id, { viewState: VIEWS })
    serve(workHub.id, { viewState: null })
  })

  it('lists every hub’s open tasks under their agent group, Needs you first', async () => {
    await renderView('All')
    expect(await screen.findByRole('header', { name: 'Needs you' })).toBeOnTheScreen()
    expect(screen.getByRole('header', { name: 'Running' })).toBeOnTheScreen()
    expect(screen.getByRole('header', { name: 'No agent' })).toBeOnTheScreen()
    // Hubs in sign-in order within a group; the done task is not listed.
    expect(titles()).toEqual(['view-task-h3', 'view-task-w1', 'view-task-h1', 'view-task-h2'])
    // Several hubs: each row says which.
    expect(screen.getByText(`API · ${workHub.label} · Waiting for you`)).toBeOnTheScreen()

    await userEvent.setup().press(screen.getByText('SDK bump'))
    expect(onOpenTask).toHaveBeenCalledWith(workHub.label, 'w1')
  })

  it('Needs me: the tasks in Needs you, by agent state only', async () => {
    await renderView('Needs me')
    expect(await screen.findByText('Release notes')).toBeOnTheScreen()
    expect(titles()).toEqual(['view-task-h3', 'view-task-w1'])
  })

  it('Bugs, one project, and any of several filters', async () => {
    await renderView('Bugs')
    expect(await screen.findByText('Login bug')).toBeOnTheScreen()
    expect(titles()).toEqual(['view-task-h2'])
  })

  it('one project: that project’s tasks, from the hub that has it', async () => {
    await renderView('API')
    expect(await screen.findByText('SDK bump')).toBeOnTheScreen()
    expect(titles()).toEqual(['view-task-w1'])
  })

  it('a task passes any of the view’s filters', async () => {
    await renderView('Review or running')
    expect(await screen.findByText('Snapshot tests')).toBeOnTheScreen()
    // w1 runs (blocked: Needs you first), h1 is in review and runs.
    expect(titles()).toEqual(['view-task-w1', 'view-task-h1'])
  })

  it('says when nothing waits on the user', async () => {
    mockFeeds.list = [
      feedOf(homeHub, boardOf({ projects: [projectOf('site')], tasks: [taskOf('x')] }))
    ]
    await renderView('Needs me')
    expect(await screen.findByText('Nothing waiting on you.')).toBeOnTheScreen()
  })

  it('says when the view is gone', async () => {
    await renderView('Deleted')
    expect(
      await screen.findByText('This view is gone. It was deleted on another device.')
    ).toBeOnTheScreen()
  })
})

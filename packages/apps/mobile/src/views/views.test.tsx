/**
 * The Views tab through its real data layer: `PhoneViewsProvider` reading the views
 * from the primary hub's `viewState` and every hub's questions (`reports.asks`), each
 * hub an in-memory tRPC backend behind a stand-in for `HubScope` (`createFakeHubs`) —
 * so a read or an answer that went to the wrong hub shows in that hub's calls. The
 * boards and agents the "Show" filters read are the feeds `useHubFeeds` hands out.
 */
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert } from 'react-native'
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
import type { HubAsk } from './view-asks'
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
      throw new Error('writes go through the question’s hub scope')
    }
  })
}))

// ---- fixtures ------------------------------------------------------------------------

const MINUTE = 60_000
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString()

function askOf(id: string, fields: Partial<HubAsk> = {}): HubAsk {
  return {
    id,
    taskId: 'h1',
    question: `Question ${id}?`,
    context: null,
    options: [],
    artifacts: [],
    author: { type: 'agent', id: 'claude-code' },
    createdAt: ago(10),
    answer: null,
    forwardedAt: null,
    source: null,
    handedTo: null,
    taskTitle: 'Task',
    projectId: 'site',
    controllerId: null,
    controllerTitle: null,
    handedToTitle: null,
    ...fields
  }
}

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

/** Home (signed in first): project "Site" with h1 (Review) and h2 (tagged bug). */
const homeFeed = () => {
  const board = boardOf({
    projects: [projectOf('site', { name: 'Site' })],
    tasks: [
      taskOf('h1', { project_id: 'site', title: 'Snapshot tests', status: 'review' }),
      taskOf('h2', { project_id: 'site', title: 'Login bug', status: 'todo' })
    ]
  })
  board.tags = [{ id: 'bug', name: 'bug' }] as never
  board.taskTags = { h2: ['bug'] }
  return feedOf(homeHub, board, {
    agents: {
      state: { ...EMPTY_TERMINAL_STATE, byId: { 'h1:h1': 'running' } },
      loaded: true,
      error: null
    }
  })
}
/** Work: project "API" with w1. */
const workFeed = () =>
  feedOf(
    workHub,
    boardOf({
      projects: [projectOf('api', { name: 'API' })],
      tasks: [taskOf('w1', { project_id: 'api', title: 'SDK bump' })]
    })
  )

interface Hub {
  viewState: string | null
  viewStateError?: string
  asksError?: string
  open: HubAsk[]
  answered: HubAsk[]
  people?: { viewerId: string; users: Array<{ id: string; name: string; email: string }> }
  /** What `reports.add` does (default: accept, delivered). */
  add?: (input: { taskId: string; report: Record<string, unknown> }) => unknown
  /** The task's own record (`reports.listForTask`), for who won. */
  taskAsks?: HubAsk[]
  /** A hub from before agents' questions (`hub.describe` lists no `task-reports`). */
  tooOld?: boolean
}

interface Served {
  settings: unknown[]
  asks: Array<{ state: string }>
  add: Array<{ taskId: string; report: Record<string, unknown> }>
  emit: (path: string, event: unknown) => void
}

function serve(hubId: string, hub: Hub): Served {
  const served: Served = { settings: [], asks: [], add: [], emit: () => undefined }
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
      'hub.describe': () => ({ features: hub.tooOld ? [] : ['task-reports'] }),
      'settings.get': (input: unknown) => {
        served.settings.push(input)
        if (hub.viewStateError) throw new Error(hub.viewStateError)
        return hub.viewState
      },
      'reports.asks': (input: { state: string }) => {
        served.asks.push(input)
        if (hub.asksError) throw new Error(hub.asksError)
        return input.state === 'open' ? hub.open : hub.answered
      },
      'reports.add': (input: { taskId: string; report: Record<string, unknown> }) => {
        served.add.push(input)
        return hub.add
          ? hub.add(input)
          : { report: { id: 'r' }, delivered: true, deliveryError: null }
      },
      'reports.listForTask': () => ({ asks: hub.taskAsks ?? [] }),
      'sharing.status': () => ({ enabled: !!hub.people, userId: hub.people?.viewerId ?? null }),
      'sharing.directory': () => hub.people?.users ?? []
    },
    subscriptions: {
      'notify.onTasksChanged': listen('notify.onTasksChanged'),
      'notify.onSettingsChanged': listen('notify.onSettingsChanged')
    }
  })
  return served
}

/** A refusal the way a hub's wire hands it over (`TRPCClientError.data.code`). */
function conflict(): Error {
  const message = 'This ask is already answered'
  return Object.assign(new Error(message), {
    error: { code: -32009, message, data: { code: 'CONFLICT', httpStatus: 409 } }
  })
}

/** Loads answered and React Query's batched notifications (a 0 ms timer) delivered. */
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
        view('Quiet', { badge: 'off' })
      ]),
      open: [askOf('a1'), askOf('a2', { taskId: 'h2' })],
      answered: []
    })
    const work = serve(workHub.id, {
      viewState: viewState([view('Work’s own')]),
      open: [askOf('w', { taskId: 'w1', projectId: 'api' })],
      answered: []
    })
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
    // Each hub's questions are read from that hub.
    expect(home.asks).toEqual([{ state: 'open' }])
    expect(work.asks).toEqual([{ state: 'open' }])

    await settle()
    // Every hub's open questions (3); API's bugs (none: w1 has no bug tag); no badge.
    expect(screen.getByTestId('view-Everything')).toHaveAccessibleName(
      'Everything, All projects, 3 open'
    )
    expect(within(screen.getByTestId('view-Everything')).getByText('3')).toBeOnTheScreen()
    expect(screen.getByTestId('view-API bugs')).toHaveAccessibleName('API bugs, API · Bugs')
    expect(within(screen.getByTestId('view-Quiet')).queryByTestId('count-badge')).toBeNull()

    await userEvent.setup().press(screen.getByText('API bugs'))
    expect(onOpen).toHaveBeenCalledWith('API bugs')
  })

  it('shows the next hub’s views when the first signed-in hub holds none', async () => {
    serve(homeHub.id, { viewState: JSON.stringify({ tabs: [] }), open: [], answered: [] })
    serve(workHub.id, { viewState: viewState([view('Work’s own')]), open: [], answered: [] })
    await renderList()
    expect(await screen.findByText('Work’s own')).toBeOnTheScreen()
    expect(screen.getByText(`From ${workHub.label}`)).toBeOnTheScreen()
    expect(screen.queryByText('Needs me')).toBeNull()
  })

  it('follows the views when they change on the desktop', async () => {
    const homeHubState: Hub = { viewState: viewState([view('One')]), open: [], answered: [] }
    const home = serve(homeHub.id, homeHubState)
    serve(workHub.id, { viewState: null, open: [], answered: [] })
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
    serve(homeHub.id, { viewState: null, open: [], answered: [] })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderList()
    expect(await screen.findByText('Needs me')).toBeOnTheScreen()
    expect(screen.getByText('Overview')).toBeOnTheScreen()
  })

  it('says so when no view is on the phone', async () => {
    serve(homeHub.id, {
      viewState: viewState([view('Hidden', { phone: false })]),
      open: [],
      answered: []
    })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderList()
    expect(await screen.findByText('No views on this phone')).toBeOnTheScreen()
  })

  it('says why the views can’t be read, and retries that hub', async () => {
    serve(homeHub.id, { viewState: null, viewStateError: 'hub said no', open: [], answered: [] })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderList()
    expect(await screen.findByText('Couldn’t load your views. hub said no')).toBeOnTheScreen()
    await userEvent.setup().press(screen.getByText('Retry'))
    expect(mockFeeds.retry).toHaveBeenCalledWith(homeHub.id)
  })
})

// ---- one view ------------------------------------------------------------------------

describe('Views: one view, one card at a time', () => {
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
    view('Needs me', { taskFilters: ['needs'] })
  ])
  const options = [
    { title: 'Re-record', description: 'Accept the new rendering as the baseline.' },
    { title: 'Pin 26.1', description: 'Stay on the old SDK until after the demo.' }
  ]

  beforeEach(() => onOpenTask.mockReset())

  it('deals the open questions the longest waiting first; Skip puts one at the back', async () => {
    serve(homeHub.id, {
      viewState: VIEWS,
      open: [
        askOf('newer', { createdAt: ago(5), question: 'Newer?' }),
        askOf('oldest', {
          createdAt: ago(30),
          question: 'Re-record or pin 26.1?',
          context: '3 snapshot tests fail after the SDK bump.',
          options,
          artifacts: ['snapshot-diff.png'],
          taskTitle: 'Snapshot tests'
        })
      ],
      answered: []
    })
    serve(workHub.id, {
      viewState: null,
      open: [
        askOf('work', { createdAt: ago(20), question: 'Work?', projectId: 'api', taskId: 'w1' })
      ],
      answered: []
    })
    await renderView('All')

    const card = within(screen.getByTestId('ask-card'))
    expect(card.getByText('Re-record or pin 26.1?')).toBeOnTheScreen()
    expect(card.getByText('3 snapshot tests fail after the SDK bump.')).toBeOnTheScreen()
    expect(card.getByText('snapshot-diff.png')).toBeOnTheScreen()
    expect(card.getByText('Pin 26.1')).toBeOnTheScreen()
    expect(card.getByText('Stay on the old SDK until after the demo.')).toBeOnTheScreen()
    expect(card.getByText(`Snapshot tests · ${homeHub.label} · waiting 30m`)).toBeOnTheScreen()
    expect(screen.getByText('1 of 3')).toBeOnTheScreen()
    expect(screen.getByText('Next: Work?')).toBeOnTheScreen()
    expect(screen.getByTestId('view-open')).toHaveTextContent('Open 3')

    await userEvent.setup().press(screen.getByTestId('ask-skip'))
    expect(within(screen.getByTestId('ask-card')).getByText('Work?')).toBeOnTheScreen()
    expect(screen.getByText('Next: Newer?')).toBeOnTheScreen()
    await userEvent.setup().press(screen.getByTestId('ask-skip'))
    await userEvent.setup().press(screen.getByTestId('ask-skip'))
    expect(
      within(screen.getByTestId('ask-card')).getByText('Re-record or pin 26.1?')
    ).toBeOnTheScreen()
  })

  it('answers with an option on the question’s own hub, then deals the next card', async () => {
    const home = serve(homeHub.id, {
      viewState: VIEWS,
      open: [askOf('later', { createdAt: ago(1), question: 'Later?' })],
      answered: []
    })
    const work = serve(workHub.id, {
      viewState: null,
      open: [
        askOf('same-id', {
          createdAt: ago(40),
          question: 'Re-record or pin 26.1?',
          options,
          taskId: 'w1',
          projectId: 'api'
        })
      ],
      answered: []
    })
    await renderView('All')
    const asksBefore = work.asks.length

    await userEvent.setup().press(screen.getByText('Pin 26.1'))
    await settle()
    expect(work.add).toEqual([
      { taskId: 'w1', report: { type: 'answer', ref: 'same-id', text: 'Pin 26.1' } }
    ])
    expect(home.add).toEqual([])
    expect(screen.getByText('Answered “Pin 26.1”. Sent to the agent.')).toBeOnTheScreen()
    expect(within(screen.getByTestId('ask-card')).getByText('Later?')).toBeOnTheScreen()
    expect(screen.getByText('The last one')).toBeOnTheScreen()
    // The hub's list is read again (the desktop's Inbox reads the same record).
    expect(work.asks.length).toBeGreaterThan(asksBefore)
  })

  it('answers in the user’s own words (typed or dictated)', async () => {
    const home = serve(homeHub.id, {
      viewState: VIEWS,
      open: [askOf('q', { question: 'Which port?' })],
      answered: []
    })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderView('All')

    expect(screen.getByTestId('ask-send')).toBeDisabled()
    await fireEvent.changeText(screen.getByTestId('ask-own-answer'), '  8788, like prod  ')
    await userEvent.setup().press(screen.getByTestId('ask-send'))
    await settle()
    expect(home.add).toEqual([
      { taskId: 'h1', report: { type: 'answer', ref: 'q', text: '8788, like prod' } }
    ])
    expect(screen.getByText('Answered “8788, like prod”. Sent to the agent.')).toBeOnTheScreen()
    expect(screen.getByText('Nothing waiting on you.')).toBeOnTheScreen()
  })

  it('when someone answered first, says who and with what, and deals the next card', async () => {
    const taken = askOf('taken', {
      createdAt: ago(30),
      question: 'Re-record or pin 26.1?',
      options
    })
    serve(homeHub.id, {
      viewState: VIEWS,
      open: [taken, askOf('next', { createdAt: ago(2), question: 'Next one?' })],
      answered: [],
      people: {
        viewerId: 'me',
        users: [
          { id: 'me', name: 'Me', email: 'me@example.com' },
          { id: 'anna', name: 'Anna', email: 'anna@example.com' }
        ]
      },
      add: () => {
        throw conflict()
      },
      taskAsks: [
        {
          ...taken,
          answer: {
            text: 'Re-record',
            author: { type: 'user', id: 'anna' },
            createdAt: ago(1)
          }
        }
      ]
    })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    await renderView('All')

    await userEvent.setup().press(screen.getByText('Pin 26.1'))
    await settle()
    expect(alert).not.toHaveBeenCalled()
    expect(screen.getByText('Anna answered first: “Re-record”')).toBeOnTheScreen()
    expect(within(screen.getByTestId('ask-card')).getByText('Next one?')).toBeOnTheScreen()
    alert.mockRestore()
  })

  it('keeps the card and says why when the hub refuses for another reason', async () => {
    serve(homeHub.id, {
      viewState: VIEWS,
      open: [askOf('q', { question: 'Which port?', options })],
      answered: [],
      add: () => {
        throw new Error('hub said no')
      }
    })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    await renderView('All')

    await userEvent.setup().press(screen.getByText('Re-record'))
    await settle()
    expect(alert).toHaveBeenCalledWith('Couldn’t answer', 'hub said no')
    expect(within(screen.getByTestId('ask-card')).getByText('Which port?')).toBeOnTheScreen()
    expect(screen.queryByTestId('ask-outcome')).toBeNull()
    alert.mockRestore()
  })

  describe('shows only the view’s project and Show filter', () => {
    beforeEach(() => {
      serve(homeHub.id, {
        viewState: VIEWS,
        open: [
          askOf('plain', { question: 'Plain?' }),
          askOf('bug', { taskId: 'h2', question: 'Bug?' }),
          askOf('held', {
            question: 'Held?',
            controllerId: 'o',
            controllerTitle: 'Orchestrator'
          })
        ],
        answered: []
      })
      serve(workHub.id, {
        viewState: null,
        open: [askOf('api', { taskId: 'w1', projectId: 'api', question: 'Api?' })],
        answered: []
      })
    })

    it('Bugs: the questions of tasks tagged bug', async () => {
      await renderView('Bugs')
      expect(within(screen.getByTestId('ask-card')).getByText('Bug?')).toBeOnTheScreen()
      expect(screen.getByText('The last one')).toBeOnTheScreen()
    })

    it('one project: that project’s questions, from the hub that has it', async () => {
      await renderView('API')
      expect(within(screen.getByTestId('ask-card')).getByText('Api?')).toBeOnTheScreen()
      expect(screen.getByText('The last one')).toBeOnTheScreen()
      // The view's name, and its project under it.
      expect(screen.getAllByText('API')).toHaveLength(2)
    })

    it('Needs me: not what an orchestrator still holds', async () => {
      await renderView('Needs me')
      expect(screen.getByTestId('view-open')).toHaveTextContent('Open 3')
      expect(screen.queryByText('Held?')).toBeNull()
    })
  })

  it('lists the answered questions with who answered, loaded only when shown', async () => {
    const answer = (text: string, id: string | null, minutes: number) => ({
      text,
      author: { type: 'user' as const, id },
      createdAt: ago(minutes)
    })
    const home = serve(homeHub.id, {
      viewState: VIEWS,
      open: [],
      answered: [
        askOf('mine', { question: 'Mine?', answer: answer('Yes', 'me', 5) }),
        askOf('hers', { question: 'Hers?', answer: answer('Pin 26.1', 'anna', 50) })
      ],
      people: {
        viewerId: 'me',
        users: [{ id: 'anna', name: 'Anna', email: 'anna@example.com' }]
      }
    })
    serve(workHub.id, {
      viewState: null,
      open: [],
      answered: [
        askOf('agent', {
          taskId: 'w1',
          projectId: 'api',
          question: 'Agent’s?',
          answer: { text: 'Done', author: { type: 'agent', id: 'codex' }, createdAt: ago(20) }
        })
      ]
    })
    await renderView('All')
    expect(screen.getByText('Nothing waiting on you.')).toBeOnTheScreen()
    expect(home.asks.filter((a) => a.state === 'answered')).toEqual([])

    await userEvent.setup().press(screen.getByTestId('view-answered'))
    await settle()
    expect(home.asks.filter((a) => a.state === 'answered')).toHaveLength(1)
    expect(
      within(screen.getByTestId('answered-mine')).getByText('You:', { exact: false })
    ).toBeOnTheScreen()
    expect(screen.getByTestId('answered-hers')).toHaveTextContent('Anna: Pin 26.1', {
      exact: false
    })
    expect(screen.getByTestId('answered-agent')).toHaveTextContent('codex: Done', { exact: false })
    // Newest answer first.
    const order = screen
      .getAllByTestId(/^answered-/)
      .map((el) => (el.props as { testID: string }).testID)
    expect(order).toEqual(['answered-mine', 'answered-agent', 'answered-hers'])

    await userEvent.setup().press(screen.getByTestId('answered-agent'))
    expect(onOpenTask).toHaveBeenCalledWith(workHub.label, 'w1')
  })

  it('opens the task for a question the agent asked with its own tool', async () => {
    serve(homeHub.id, {
      viewState: VIEWS,
      open: [askOf('hooked', { question: 'Allow the edit?', source: 'hook', options })],
      answered: []
    })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderView('All')
    expect(screen.queryByText('Re-record')).toBeNull()
    expect(screen.getByText('Asked in the agent’s own session: answer it there.')).toBeOnTheScreen()
    await userEvent.setup().press(screen.getByText('Open the task'))
    expect(onOpenTask).toHaveBeenCalledWith(homeHub.label, 'h1')
  })

  it('says who holds a question, and Take back passes a handed one back to the user', async () => {
    const home = serve(homeHub.id, {
      viewState: VIEWS,
      open: [askOf('handed', { question: 'Handed?', handedTo: 'h9', handedToTitle: 'Helper' })],
      answered: []
    })
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderView('All')
    expect(screen.getByTestId('ask-holder')).toHaveTextContent(
      'With Helper. It answers here, or passes it back to you.',
      { exact: false }
    )
    await userEvent.setup().press(screen.getByText('Take back'))
    await settle()
    expect(home.add).toEqual([{ taskId: 'h1', report: { type: 'forward', ref: 'handed' } }])
  })

  it('a hub whose questions can’t be read says so; the other hubs’ still come up', async () => {
    serve(homeHub.id, { viewState: VIEWS, open: [askOf('q', { question: 'Home?' })], answered: [] })
    serve(workHub.id, { viewState: null, open: [], answered: [], asksError: 'update the hub' })
    await renderView('All')
    expect(within(screen.getByTestId('ask-card')).getByText('Home?')).toBeOnTheScreen()
    expect(
      screen.getByText(`Couldn’t load the questions of ${workHub.label}. update the hub`)
    ).toBeOnTheScreen()
  })

  it('a hub older than questions is never asked for them, and says so', async () => {
    serve(homeHub.id, { viewState: VIEWS, open: [askOf('q', { question: 'Home?' })], answered: [] })
    const work = serve(workHub.id, { viewState: null, open: [], answered: [], tooOld: true })
    await renderView('All')
    expect(within(screen.getByTestId('ask-card')).getByText('Home?')).toBeOnTheScreen()
    expect(
      screen.getByText(
        `Couldn’t load the questions of ${workHub.label}. This hub needs an update to show questions.`
      )
    ).toBeOnTheScreen()
    expect(work.asks).toEqual([])
  })

  it('a question asked meanwhile comes up when its hub says tasks changed', async () => {
    const homeState: Hub = { viewState: VIEWS, open: [], answered: [] }
    const home = serve(homeHub.id, homeState)
    serve(workHub.id, { viewState: null, open: [], answered: [] })
    await renderView('All')
    expect(screen.getByText('Nothing waiting on you.')).toBeOnTheScreen()

    homeState.open = [askOf('fresh', { question: 'Fresh?' })]
    await act(async () => home.emit('notify.onTasksChanged', { taskIds: ['h1'] }))
    await settle()
    expect(within(screen.getByTestId('ask-card')).getByText('Fresh?')).toBeOnTheScreen()
  })
})

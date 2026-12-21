import type { TerminalState } from '@slayzone/terminal-contracts'
import { EMPTY_TERMINAL_STATE } from '@slayzone/terminal/terminal-state'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import type { HubFeed } from '../hub-board'
import { boardOf, feedOf, homeHub, projectOf, taskOf } from '../hubs/testing'
import { AttentionSheet } from './AttentionSheet'

const mockMutate = jest.fn((_input: unknown) => Promise.resolve())
const mockBackToTodo = jest.fn((_input: unknown) => Promise.resolve())
/** The hub's `hub.describe` features (null: it can't be asked). */
const mockHub: { features: string[] | null } = { features: null }
jest.mock('../hub-connections', () => ({
  useHubFeeds: () => ({
    // One client per hub, as `clientFor` gives (its `hub.describe` answer is kept per client).
    clientFor: () => mockClient
  })
}))
let mockClient: object = {}
beforeEach(() => {
  mockMutate.mockClear()
  mockBackToTodo.mockClear()
  mockClient = {
    hub: {
      describe: {
        query: async () => {
          if (!mockHub.features) throw new Error('unreachable')
          return { features: mockHub.features }
        }
      }
    },
    task: { update: { mutate: mockMutate }, backToTodo: { mutate: mockBackToTodo } }
  }
})

const agents = (byId: Record<string, TerminalState>) => ({
  state: { ...EMPTY_TERMINAL_STATE, byId },
  loaded: true,
  error: null
})

const show = (feeds: HubFeed[]) =>
  render(
    <AttentionSheet
      feeds={feeds}
      visible
      project={null}
      onOpen={() => undefined}
      onClose={() => undefined}
    />
  )

describe('AttentionSheet', () => {
  it('says it is loading — not "No agents" — until the hub’s agents are in', async () => {
    await show([feedOf(homeHub, boardOf({ tasks: [taskOf('a')] }))])
    const sheet = within(screen.getByTestId('attention-sheet'))
    expect(sheet.getByText('Loading agents…')).toBeOnTheScreen()
    expect(sheet.queryByText('No agents')).toBeNull()
  })

  it('says why the agents could not be listed', async () => {
    await show([
      feedOf(homeHub, boardOf({}), {
        agents: { state: EMPTY_TERMINAL_STATE, loaded: false, error: 'socket closed' }
      })
    ])
    expect(
      screen.getByText(`Couldn’t load the agents. ${homeHub.label}: socket closed`)
    ).toBeOnTheScreen()
  })

  it('lists the agents under a header per group', async () => {
    await show([
      feedOf(
        homeHub,
        boardOf({
          projects: [projectOf('p', { name: 'Website' })],
          tasks: [
            taskOf('run', { title: 'Cookie banner' }),
            taskOf('wait', { title: 'Landing', status: 'in_progress' })
          ]
        }),
        { agents: agents({ 'run:run': 'running', 'wait:wait': 'idle' }) }
      )
    ])
    const sheet = within(screen.getByTestId('attention-sheet'))
    expect(sheet.getByRole('header', { name: 'Needs you' })).toBeOnTheScreen()
    expect(sheet.getByRole('header', { name: 'Running' })).toBeOnTheScreen()
    expect(sheet.queryByText('No agents')).toBeNull()
  })

  const QUEUED = [
    {
      id: 'queued',
      label: 'Queued',
      color: 'col-blue',
      position: 0,
      category: 'unstarted' as const
    },
    { id: 'doing', label: 'Doing', color: 'col-yellow', position: 1, category: 'started' as const },
    {
      id: 'shipped',
      label: 'Shipped',
      color: 'col-green',
      position: 2,
      category: 'completed' as const
    }
  ]
  const startedAndNot = () => [
    feedOf(
      homeHub,
      boardOf({
        projects: [projectOf('p'), projectOf('q', { columns_config: QUEUED })],
        tasks: [
          taskOf('wait', { title: 'Landing', status: 'in_progress' }),
          taskOf('run', { title: 'Cookie banner' }),
          taskOf('flow', { title: 'Signup flow', project_id: 'q', status: 'doing' })
        ]
      }),
      { agents: agents({ 'wait:wait': 'idle', 'run:run': 'running', 'flow:flow': 'running' }) }
    )
  ]

  it('Back to Todo on a started task: named for its project’s Todo column, the hub’s op', async () => {
    mockHub.features = ['task-actions', 'back-to-todo']
    await show(startedAndNot())
    // Not started (Todo): nothing to go back from.
    expect(screen.queryByTestId('attention-back-to-todo-run')).toBeNull()
    expect(screen.getByRole('button', { name: 'Back to Queued: Signup flow' })).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('button', { name: 'Back to Todo: Landing' }))
    await waitFor(() => expect(mockBackToTodo).toHaveBeenCalledWith({ ids: ['wait'] }))
    expect(mockMutate).not.toHaveBeenCalled()
  })

  it('Back to Todo on a hub without the op: the task moves to its Todo column, read', async () => {
    mockHub.features = ['task-actions']
    await show(startedAndNot())
    await fireEvent.press(screen.getByRole('button', { name: 'Back to Queued: Signup flow' }))
    await waitFor(() =>
      expect(mockMutate).toHaveBeenCalledWith({
        id: 'flow',
        status: 'queued',
        acknowledged: true,
        needsAttention: false
      })
    )
  })

  it('shows an unread dot apart from the agent’s group', async () => {
    await show([
      feedOf(
        homeHub,
        boardOf({
          projects: [projectOf('p')],
          tasks: [taskOf('a', { title: 'Seen', needs_attention: true } as never)]
        }),
        { agents: agents({ 'a:a': 'idle' }) }
      )
    ])
    // In Todo, stopped: Idle by the default rules, however unread.
    expect(screen.getByRole('header', { name: 'Idle' })).toBeOnTheScreen()
    expect(screen.getByTestId('attention-unread-a')).toBeOnTheScreen()
    expect(screen.queryByTestId('attention-back-to-todo-a')).toBeNull()
  })
})

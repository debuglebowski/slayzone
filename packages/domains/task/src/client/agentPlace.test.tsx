// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import {
  agentHolderOf,
  claimAgent,
  registerAgentPlace,
  TASK_TAB_PLACE,
  unregisterAgentPlace,
  useAgentPlace,
  type AgentPlace
} from './agentPlace'

afterEach(cleanup)

const VIEW: AgentPlace = { id: 'view:v1:orchestrator:1', label: 'the Orchestrator panel' }
const INBOX: AgentPlace = { id: 'view:v1:inbox:1:chat', label: 'the Inbox' }

describe('agent places (store)', () => {
  it('the first place holds it; later ones wait below; a claim takes it', () => {
    registerAgentPlace('t1', TASK_TAB_PLACE)
    registerAgentPlace('t1', VIEW)
    expect(agentHolderOf('t1')?.id).toBe('tab')
    claimAgent('t1', VIEW.id)
    expect(agentHolderOf('t1')?.id).toBe(VIEW.id)
    // The holder leaves: the next one has it.
    unregisterAgentPlace('t1', VIEW.id)
    expect(agentHolderOf('t1')?.id).toBe('tab')
    unregisterAgentPlace('t1', 'tab')
    expect(agentHolderOf('t1')).toBeNull()
  })

  it('a claim by a place that is not mounted does nothing', () => {
    registerAgentPlace('t2', TASK_TAB_PLACE)
    claimAgent('t2', 'nowhere')
    expect(agentHolderOf('t2')?.id).toBe('tab')
    unregisterAgentPlace('t2', 'tab')
  })

  it('tasks are separate', () => {
    registerAgentPlace('t3', VIEW)
    registerAgentPlace('t4', TASK_TAB_PLACE)
    expect(agentHolderOf('t3')?.id).toBe(VIEW.id)
    expect(agentHolderOf('t4')?.id).toBe('tab')
    unregisterAgentPlace('t3', VIEW.id)
    unregisterAgentPlace('t4', 'tab')
  })
})

/** Renders a place and shows what it would mount. */
function Place({
  taskId,
  place,
  onScreen
}: {
  taskId: string
  place: AgentPlace
  onScreen: boolean
}) {
  const { holds, elsewhere, take } = useAgentPlace(taskId, place, onScreen)
  return (
    <button type="button" data-testid={place.id} onClick={take}>
      {holds ? 'agent' : elsewhere ? `in ${elsewhere.label}` : 'pending'}
    </button>
  )
}

describe('useAgentPlace', () => {
  it('the tab shows the agent at once; a view on screen takes it, off screen it waits', () => {
    const { getByTestId, rerender } = render(
      <>
        <Place taskId="h1" place={TASK_TAB_PLACE} onScreen />
        <Place taskId="h1" place={VIEW} onScreen={false} />
      </>
    )
    expect(getByTestId('tab').textContent).toBe('agent')
    expect(getByTestId(VIEW.id).textContent).toBe('in its task tab')

    // The view comes on screen (the tab goes to the background).
    rerender(
      <>
        <Place taskId="h1" place={TASK_TAB_PLACE} onScreen={false} />
        <Place taskId="h1" place={VIEW} onScreen />
      </>
    )
    expect(getByTestId(VIEW.id).textContent).toBe('agent')
    expect(getByTestId('tab').textContent).toBe('in the Orchestrator panel')

    // Show here, from the tab.
    act(() => getByTestId('tab').click())
    expect(getByTestId('tab').textContent).toBe('agent')
    expect(getByTestId(VIEW.id).textContent).toBe('in its task tab')
  })

  it('never lets two places show it: only one holds, whatever mounts together', () => {
    const { getByTestId, rerender } = render(
      <>
        <Place taskId="h2" place={VIEW} onScreen={false} />
        <Place taskId="h2" place={INBOX} onScreen={false} />
      </>
    )
    const shown = () => [VIEW.id, INBOX.id].filter((id) => getByTestId(id).textContent === 'agent')
    expect(shown()).toHaveLength(1)
    rerender(
      <>
        <Place taskId="h2" place={VIEW} onScreen={false} />
        <Place taskId="h2" place={INBOX} onScreen />
      </>
    )
    expect(shown()).toEqual([INBOX.id])
  })

  it('a view alone holds it; when it goes, nothing is left', () => {
    const { getByTestId, unmount } = render(<Place taskId="h3" place={VIEW} onScreen={false} />)
    expect(getByTestId(VIEW.id).textContent).toBe('agent')
    unmount()
    expect(agentHolderOf('h3')).toBeNull()
  })
})

import { NO_OPEN_ASKS } from '../agents/hub-agents'
import { homeHub, workHub } from '../hubs/testing'
import { openAskKeysOf } from './open-asks'
import type { HubAsks } from './view-asks'

const loaded = (taskIds: string[]) => ({
  asks: taskIds.map((taskId, i) => ({ id: `q${i}`, taskId })) as never,
  pending: false,
  error: null
})
const NONE = { asks: undefined, pending: true, error: null }

describe('openAskKeysOf', () => {
  it('keys every hub’s open questions by hub + task (hubs may share task ids)', () => {
    const hubs: HubAsks[] = [
      {
        hub: homeHub,
        open: loaded(['a', 'a', 'b']),
        answered: NONE,
        people: null
      },
      { hub: workHub, open: loaded(['a']), answered: NONE, people: null }
    ]
    expect([...openAskKeysOf(hubs)].sort()).toEqual(
      [`${homeHub.id}\na`, `${homeHub.id}\nb`, `${workHub.id}\na`].sort()
    )
  })

  it('none while the lists load (or on a hub too old to keep questions)', () => {
    expect(openAskKeysOf([{ hub: homeHub, open: NONE, answered: NONE, people: null }])).toBe(
      NO_OPEN_ASKS
    )
  })
})

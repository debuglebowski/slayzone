import { agentStateLabel } from './agent-status'

describe('agentStateLabel', () => {
  it("uses desktop's words for each state", () => {
    expect(agentStateLabel('running')).toBe('Active')
    expect(agentStateLabel('hibernated')).toBe('Paused')
    expect(agentStateLabel('dead')).toBe('Stopped')
  })
})

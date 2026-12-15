import { describe, expect, it } from 'vitest'
import { ccsAgentTemplates, parseCcsAuthList, planCcsSync } from './ccs-agents'

const listJson = (profiles: unknown[]) => JSON.stringify({ version: '7.65.1', profiles })

describe('parseCcsAuthList', () => {
  it('reads the account profile names and nothing else', () => {
    const out = listJson([
      { name: 'work', type: 'account', is_default: false, instance_path: '/x/work' },
      { name: 'personal', type: 'account', is_default: true, instance_path: '/x/personal' }
    ])
    expect(parseCcsAuthList(out)).toEqual(['work', 'personal'])
  })

  it('skips names CCS itself would refuse (they could not be a shell word)', () => {
    const out = listJson([{ name: 'ok_1' }, { name: '1bad' }, { name: 'a b' }, { name: "x';rm" }])
    expect(parseCcsAuthList(out)).toEqual(['ok_1'])
  })

  it('takes JSON after leading log lines', () => {
    expect(parseCcsAuthList(`[i] note\n${listJson([{ name: 'work' }])}`)).toEqual(['work'])
  })

  it('is null for output of another shape', () => {
    expect(parseCcsAuthList('not json')).toBeNull()
    expect(parseCcsAuthList('{"profiles":"nope"}')).toBeNull()
  })

  it('is an empty list when CCS has no accounts', () => {
    expect(parseCcsAuthList(listJson([]))).toEqual([])
  })
})

describe('ccsAgentTemplates', () => {
  it('a terminal agent: Claude Code through ccs with slay-minted session ids', () => {
    expect(ccsAgentTemplates('work')[0]).toEqual({
      id: 'ccs-work',
      profile: 'work',
      flagsFrom: 'claude-code',
      label: 'Claude · work (CCS)',
      type: 'claude-code',
      initialCommand: 'ccs work --session-id {id} {flags}',
      resumeCommand: 'ccs work --resume {id} {flags}',
      // `-p` makes ccs route to its own delegation, never to claude
      headlessCommand: 'ccs work --print {prompt} {flags}'
    })
  })

  it('a chat agent: no terminal commands, Claude chat flags', () => {
    expect(ccsAgentTemplates('work')[1]).toEqual({
      id: 'ccschat-work',
      profile: 'work',
      flagsFrom: 'claude-chat',
      label: 'Claude Chat · work (CCS)',
      type: 'claude-code',
      initialCommand: null,
      resumeCommand: null,
      headlessCommand: 'ccs work --print {prompt} {flags}'
    })
  })
})

describe('planCcsSync', () => {
  const ids = (ts: { id: string }[]) => ts.map((t) => t.id)
  const row = (id: string, enabled: boolean) => ({ id, enabled })

  it('adds both agents of a new profile', () => {
    const plan = planCcsSync(['work'], [])
    expect(ids(plan.add)).toEqual(['ccs-work', 'ccschat-work'])
    expect(ids(plan.refresh)).toEqual(['ccs-work', 'ccschat-work'])
    expect(plan.disable).toEqual([])
  })

  it('adds only the missing chat agent of a profile synced before chat agents existed', () => {
    const plan = planCcsSync(['work'], [row('ccs-work', true)])
    expect(ids(plan.add)).toEqual(['ccschat-work'])
    expect(ids(plan.refresh)).toEqual(['ccs-work', 'ccschat-work'])
  })

  it("disables a gone profile's enabled agents, refreshes them when it is back", () => {
    const gone = planCcsSync([], [row('ccs-work', true), row('ccschat-work', true)])
    expect(gone.disable).toEqual(['ccs-work', 'ccschat-work'])
    expect(gone.add).toEqual([])
    const back = planCcsSync(['work'], [row('ccs-work', false), row('ccschat-work', false)])
    expect(back.add).toEqual([])
    expect(ids(back.refresh)).toEqual(['ccs-work', 'ccschat-work'])
    expect(back.disable).toEqual([])
  })

  it('leaves an agent the user disabled alone', () => {
    expect(planCcsSync([], [row('ccs-work', false)])).toEqual({ add: [], refresh: [], disable: [] })
  })
})

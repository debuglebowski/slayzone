import { describe, expect, it } from 'vitest'
import { ccsAgentTemplate, parseCcsAuthList, planCcsSync } from './ccs-agents'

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

describe('ccsAgentTemplate', () => {
  it('runs Claude Code through ccs with slay-minted session ids', () => {
    expect(ccsAgentTemplate('work')).toEqual({
      id: 'ccs-work',
      label: 'Claude · work (CCS)',
      type: 'claude-code',
      initialCommand: 'ccs work --session-id {id} {flags}',
      resumeCommand: 'ccs work --resume {id} {flags}',
      // `-p` makes ccs route to its own delegation, never to claude
      headlessCommand: 'ccs work --print {prompt} {flags}'
    })
  })
})

describe('planCcsSync', () => {
  const row = (ref: string, enabled: boolean, missing = false) => ({
    id: `ccs-${ref}`,
    sourceRef: ref,
    enabled,
    sourceMissing: missing
  })

  it('adds new profiles', () => {
    expect(planCcsSync(['work'], [])).toEqual({ add: ['work'], refresh: ['work'], disable: [] })
  })

  it('disables an enabled agent whose profile is gone, re-enables it when it is back', () => {
    expect(planCcsSync([], [row('work', true)])).toEqual({
      add: [],
      refresh: [],
      disable: ['ccs-work']
    })
    expect(planCcsSync(['work'], [row('work', false, true)])).toEqual({
      add: [],
      refresh: ['work'],
      disable: []
    })
  })

  it('leaves an agent the user disabled alone', () => {
    expect(planCcsSync([], [row('work', false)])).toEqual({ add: [], refresh: [], disable: [] })
  })
})

import { describe, expect, it } from 'vitest'
import { matchProjectRef } from './project-ref'

const P = [
  { id: 'aaaa1111-0000', name: 'SlayZone' },
  { id: 'bbbb2222-0000', name: 'SlayZone Website' },
  { id: 'cccc3333-0000', name: 'Make no mistakes' }
]

describe('matchProjectRef', () => {
  it('an exact name wins over names that only contain it (any case)', () => {
    expect(matchProjectRef(P, 'SlayZone')).toEqual({ kind: 'match', project: P[0] })
    expect(matchProjectRef(P, 'slayzone')).toEqual({ kind: 'match', project: P[0] })
  })

  it('an exact id wins over everything', () => {
    const tricky = [...P, { id: 'x', name: 'aaaa1111-0000' }]
    expect(matchProjectRef(tricky, 'aaaa1111-0000')).toEqual({ kind: 'match', project: P[0] })
  })

  it('a unique substring of a name matches', () => {
    expect(matchProjectRef(P, 'website')).toEqual({ kind: 'match', project: P[1] })
  })

  it('several names containing it, none exactly, is ambiguous', () => {
    expect(matchProjectRef(P, 'slay')).toEqual({ kind: 'ambiguous', projects: [P[0], P[1]] })
  })

  it('falls back to a unique id prefix', () => {
    expect(matchProjectRef(P, 'cccc')).toEqual({ kind: 'match', project: P[2] })
  })

  it('reports none', () => {
    expect(matchProjectRef(P, 'nope')).toEqual({ kind: 'none' })
    expect(matchProjectRef(P, '  ')).toEqual({ kind: 'none' })
  })

  it('two projects with the same exact name stay ambiguous', () => {
    const twins = [...P, { id: 'dddd', name: 'slayzone' }]
    expect(matchProjectRef(twins, 'SlayZone')).toEqual({
      kind: 'ambiguous',
      projects: [P[0], twins[3]]
    })
  })
})

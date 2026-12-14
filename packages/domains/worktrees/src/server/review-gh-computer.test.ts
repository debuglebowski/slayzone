import { describe, expect, test } from 'vitest'
import {
  GhComputerUnavailableError,
  pickGhAccountComputer,
  type GhAccountCandidate
} from './review-gh-computer'

const mac: GhAccountCandidate = { id: 'mac', name: 'mac', isDefault: false, state: 'ok' }
const comet: GhAccountCandidate = {
  id: 'comet',
  name: 'golden-comet',
  isDefault: true,
  state: 'ok'
}

describe('pickGhAccountComputer', () => {
  test('automatic: the default computer when its gh can answer', () => {
    expect(pickGhAccountComputer([mac, comet], null)).toEqual({
      computer: comet,
      chosen: false,
      fallbackFrom: null
    })
  })

  test.each(['needs-update', 'update-pending', 'signed-out'] as const)(
    'automatic: the default %s → another capable computer, saying so',
    (state) => {
      const stale = { ...comet, state }
      expect(pickGhAccountComputer([stale, mac], null)).toEqual({
        computer: mac,
        chosen: false,
        fallbackFrom: { id: 'comet', name: 'golden-comet', state }
      })
    }
  )

  test('automatic, no default (several, none local-named): the first capable one', () => {
    const a = { ...mac, id: 'a', name: 'a', state: 'needs-update' as const }
    const b = { ...mac, id: 'b', name: 'b' }
    expect(pickGhAccountComputer([a, b], null)).toEqual({
      computer: b,
      chosen: false,
      fallbackFrom: null
    })
  })

  test('none capable, one signed out: that one (its refusal says to sign in)', () => {
    const out = { ...mac, state: 'signed-out' as const }
    const old = { ...comet, state: 'needs-update' as const }
    expect(pickGhAccountComputer([old, out], null)?.computer).toBe(out)
  })

  test('none capable at all: a refusal naming each and why', () => {
    const old = { ...comet, state: 'needs-update' as const }
    const pending = { ...mac, state: 'update-pending' as const }
    let err: unknown
    try {
      pickGhAccountComputer([old, pending], null)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(GhComputerUnavailableError)
    expect((err as Error).message).toMatch(/golden-comet.*SlayZone update/)
    expect((err as Error).message).toMatch(/mac.*update is pending/)
  })

  test('no computer at all: null (the caller says "connect a computer")', () => {
    expect(pickGhAccountComputer([], null)).toBeNull()
  })

  test('the user chose one: it, whatever its state (its own error says why)', () => {
    const old = { ...mac, state: 'needs-update' as const }
    expect(pickGhAccountComputer([comet, old], 'mac')).toEqual({
      computer: old,
      chosen: true,
      fallbackFrom: null
    })
  })

  test('the chosen one is not connected (or not yours): automatic, saying so', () => {
    expect(pickGhAccountComputer([comet, mac], 'gone')).toEqual({
      computer: comet,
      chosen: false,
      fallbackFrom: { id: 'gone', name: null, state: 'offline' }
    })
  })
})

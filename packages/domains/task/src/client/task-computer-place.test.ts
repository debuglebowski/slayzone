import { describe, expect, test } from 'vitest'
import { taskComputerPlace } from './task-computer-place'

const computers = [
  { id: 'hub-own', name: 'MacBook Pro', usable: true, onHubMachine: true },
  { id: 'studio', name: 'Mac Studio', usable: true, onHubMachine: false },
  { id: 'devbox', name: 'devbox', usable: false, onHubMachine: false }
]

describe('local hub', () => {
  const at = (computerId: string | null, list = computers) =>
    taskComputerPlace({ computerId, hubIsLocal: true, myComputerIdOnHub: null, computers: list })

  test('the hub’s own computer is local', () => {
    expect(at('hub-own')).toEqual({ where: 'local', name: 'MacBook Pro', offline: false })
  })
  test('no binding runs on the hub’s own computer: local', () => {
    expect(at(null)).toEqual({ where: 'local', name: 'MacBook Pro', offline: false })
  })
  test('any other computer is remote, offline when not usable', () => {
    expect(at('studio')).toEqual({ where: 'remote', name: 'Mac Studio', offline: false })
    expect(at('devbox')).toEqual({ where: 'remote', name: 'devbox', offline: true })
  })
  test('a computer the list does not show: remote, name and state unknown', () => {
    expect(at('hidden')).toEqual({ where: 'remote', name: null, offline: false })
  })
  test('list not in yet: no answer rather than a guess', () => {
    expect(
      taskComputerPlace({
        computerId: 'studio',
        hubIsLocal: true,
        myComputerIdOnHub: null,
        computers: undefined
      })
    ).toBeNull()
  })
})

describe('remote hub', () => {
  const at = (computerId: string | null, mine: string | null) =>
    taskComputerPlace({ computerId, hubIsLocal: false, myComputerIdOnHub: mine, computers })

  test('bound to this device’s computer there: local', () => {
    expect(at('studio', 'studio')).toEqual({ where: 'local', name: 'Mac Studio', offline: false })
  })
  test('anything else is remote, including no binding (runs on the hub’s machine)', () => {
    expect(at('devbox', 'studio')?.where).toBe('remote')
    expect(at(null, 'studio')).toEqual({ where: 'remote', name: 'MacBook Pro', offline: false })
    expect(at('studio', null)?.where).toBe('remote')
  })
})

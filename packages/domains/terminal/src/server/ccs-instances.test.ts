import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ccsInstanceDir,
  ccsInstances,
  enableCcsInstanceLookup,
  parseCcsInstances
} from './ccs-instances'

const listing = (profiles: object[]) => JSON.stringify({ version: '7.65.1', profiles })

describe('parseCcsInstances', () => {
  it('reads each profile name and absolute instance_path', () => {
    expect(
      parseCcsInstances(
        `[i] banner\n${listing([
          { name: 'work', type: 'account', instance_path: '/h/.ccs/instances/work' },
          { name: 'bad name', instance_path: '/x' },
          { name: 'rel', instance_path: 'instances/rel' },
          { name: 'none' },
          { name: 'work', instance_path: '/dup' }
        ])}`
      )
    ).toEqual([{ profile: 'work', dir: '/h/.ccs/instances/work' }])
  })

  it('unusable output = none', () => {
    expect(parseCcsInstances('nope')).toEqual([])
    expect(parseCcsInstances('{"profiles":3}')).toEqual([])
  })
})

describe('ccsInstances', () => {
  afterEach(() => enableCcsInstanceLookup(null))

  it('off by default: never asks', async () => {
    expect(await ccsInstances()).toEqual([])
    expect(await ccsInstanceDir('work')).toBeNull()
  })

  it('asks once per 30 s, shared by concurrent callers; a failure = none', async () => {
    const source = vi.fn(async () => [{ profile: 'work', dir: '/w' }])
    enableCcsInstanceLookup(source)
    let now = 1_000
    const clock = () => now
    const [a, b] = await Promise.all([ccsInstances(clock), ccsInstances(clock)])
    expect(a).toEqual([{ profile: 'work', dir: '/w' }])
    expect(b).toBe(a)
    now += 29_000
    await ccsInstances(clock)
    expect(source).toHaveBeenCalledTimes(1)
    now += 2_000
    await ccsInstances(clock)
    expect(source).toHaveBeenCalledTimes(2)

    enableCcsInstanceLookup(async () => {
      throw new Error('boom')
    })
    expect(await ccsInstances(clock)).toEqual([])
  })
})

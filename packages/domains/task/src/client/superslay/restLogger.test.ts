import { describe, expect, it } from 'vitest'
import { REST_HEARTBEAT_MS, REST_STALE_MS } from '@slayzone/rest'
import { RestLogger, type RestLogApi } from './restLogger'

const MIN = 60_000

function setup() {
  const calls: string[] = []
  let n = 0
  let now = 1_000 * MIN
  const api: RestLogApi = {
    open: (e) => {
      calls.push(
        `open ${e.id} ${e.kind} ${e.start}${e.end != null ? `-${e.end}` : ''}${e.breakId ? ` ${e.breakId}` : ''}${e.reason ? ` (${e.reason})` : ''}`
      )
    },
    close: (id, end) => {
      calls.push(`close ${id} ${end}`)
    },
    touch: (ids, at) => {
      calls.push(`touch ${ids.join(',')} ${at}`)
    }
  }
  const log = new RestLogger({ api, now: () => now, newId: () => `e${++n}` })
  return {
    log,
    calls,
    at: (t: number) => {
      now = t
    },
    get now() {
      return now
    }
  }
}

describe('RestLogger', () => {
  it('slaying: opened when SuperSlay opens, heard from, closed when it closes', () => {
    const s = setup()
    const t0 = s.now
    s.log.setSlaying(true)
    s.log.setSlaying(true)
    s.at(t0 + REST_HEARTBEAT_MS)
    s.log.beat()
    s.at(t0 + 2 * REST_HEARTBEAT_MS)
    s.log.setSlaying(false)
    expect(s.calls).toEqual([
      `open e1 slaying ${t0}`,
      `touch e1 ${t0 + REST_HEARTBEAT_MS}`,
      `close e1 ${t0 + 2 * REST_HEARTBEAT_MS}`
    ])
  })

  it('away from when the computer was last used, until it is used again', () => {
    const s = setup()
    const t0 = s.now
    s.log.idle(4 * 60, 5)
    expect(s.calls).toEqual([])
    s.log.idle(6 * 60, 5)
    s.log.idle(10 * 60, 5)
    s.at(t0 + 12 * MIN)
    s.log.idle(30, 5)
    expect(s.calls).toEqual([`open e1 away ${t0 - 6 * MIN}`, `close e1 ${t0 + 12 * MIN - 30_000}`])
  })

  it('a shell that cannot tell idle time logs no away', () => {
    const s = setup()
    s.log.idle(null, 5)
    expect(s.calls).toEqual([])
  })

  it('beats missed (the computer slept): away for the gap; slaying again after it', () => {
    const s = setup()
    const t0 = s.now
    s.log.setSlaying(true)
    const back = t0 + REST_STALE_MS + 20 * MIN
    s.at(back)
    s.log.beat()
    expect(s.calls).toEqual([
      `open e1 slaying ${t0}`,
      `close e1 ${t0}`,
      `open e2 away ${t0}-${back}`,
      `open e3 slaying ${back}`
    ])
  })

  it('stop closes what is still going', () => {
    const s = setup()
    const t0 = s.now
    s.log.setSlaying(true)
    s.log.idle(10 * 60, 5)
    s.log.stop()
    expect(s.calls).toEqual([
      `open e1 slaying ${t0}`,
      `open e2 away ${t0 - 10 * MIN}`,
      `close e1 ${t0}`,
      `close e2 ${t0}`
    ])
  })

  it('a break: slaying stops for it, the break is heard from, slaying again after', () => {
    const s = setup()
    const t0 = s.now
    s.log.setSlaying(true)
    s.at(t0 + MIN)
    s.log.startBreak({ breakId: 'walk', reason: 'full' })
    s.log.setSlaying(true)
    s.at(t0 + 2 * MIN)
    s.log.beat()
    s.at(t0 + 11 * MIN)
    s.log.endBreak()
    expect(s.calls).toEqual([
      `open e1 slaying ${t0}`,
      `close e1 ${t0 + MIN}`,
      `open e2 break ${t0 + MIN} walk (full)`,
      `touch e2 ${t0 + 2 * MIN}`,
      `close e2 ${t0 + 11 * MIN}`,
      `open e3 slaying ${t0 + 11 * MIN}`
    ])
    expect(s.log.onBreak).toBe(false)
  })

  it('a break with SuperSlay closed after it: no slaying; slept through: the break goes on', () => {
    const s = setup()
    const t0 = s.now
    s.log.startBreak({ breakId: null, reason: 'clock' })
    expect(s.log.onBreak).toBe(true)
    const back = t0 + REST_STALE_MS + 5 * MIN
    s.at(back)
    s.log.beat()
    s.log.endBreak()
    expect(s.calls).toEqual([
      `open e1 break ${t0} (clock)`,
      `close e1 ${t0}`,
      `open e2 away ${t0}-${back}`,
      `open e3 break ${back} (clock)`,
      `close e3 ${back}`
    ])
  })

  it('Later: a skip until then, logged whole', () => {
    const s = setup()
    const t0 = s.now
    s.log.later({ until: t0 + 10 * MIN, breakId: 'stretch', reason: 'full' })
    expect(s.calls).toEqual([`open e1 skipped ${t0}-${t0 + 10 * MIN} stretch (full)`])
  })

  it('stop ends a break too', () => {
    const s = setup()
    const t0 = s.now
    s.log.startBreak({ breakId: 'eyes', reason: 'full' })
    s.log.stop()
    expect(s.calls).toEqual([`open e1 break ${t0} eyes (full)`, `close e1 ${t0}`])
    expect(s.log.onBreak).toBe(false)
  })
})

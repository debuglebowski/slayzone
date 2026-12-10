import { beforeEach, describe, expect, it } from 'vitest'
import { useTabStore } from '@slayzone/tabs-state'
import { closeSuperSlay, getSuperSlayState, openSuperSlay } from './superSlayStore'

const loadSaved = (superSlayOpen: boolean): void =>
  useTabStore.getState()._loadState({
    tabs: [{ type: 'home' }],
    activeTabIndex: 0,
    selectedProjectId: '',
    superSlayOpen
  })

describe('SuperSlay open across restarts', () => {
  beforeEach(() => closeSuperSlay())

  it('saves open and closed with the view state', () => {
    openSuperSlay()
    expect(useTabStore.getState().superSlayOpen).toBe(true)
    closeSuperSlay()
    expect(useTabStore.getState().superSlayOpen).toBe(false)
  })

  it('a launch that finds it saved open opens it, with a new session', () => {
    loadSaved(true)
    const s = getSuperSlayState()
    expect(s.open).toBe(true)
    expect(s.session?.ended).toBe(false)
    expect(s.session?.tally).toBeNull()
  })

  it('a launch that finds it saved closed closes it', () => {
    openSuperSlay()
    loadSaved(false)
    expect(getSuperSlayState().open).toBe(false)
    expect(getSuperSlayState().session).toBeNull()
  })
})

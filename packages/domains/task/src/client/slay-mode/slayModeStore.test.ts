import { beforeEach, describe, expect, it } from 'vitest'
import { useTabStore } from '@slayzone/tabs-state'
import { closeSlayMode, getSlayModeState, openSlayMode } from './slayModeStore'

const loadSaved = (slayModeOpen: boolean): void =>
  useTabStore.getState()._loadState({
    tabs: [{ type: 'home' }],
    activeTabIndex: 0,
    selectedProjectId: '',
    slayModeOpen
  })

describe('Slay Mode open across restarts', () => {
  beforeEach(() => closeSlayMode())

  it('saves open and closed with the view state', () => {
    openSlayMode()
    expect(useTabStore.getState().slayModeOpen).toBe(true)
    closeSlayMode()
    expect(useTabStore.getState().slayModeOpen).toBe(false)
  })

  it('a launch that finds it saved open opens it, with a new session', () => {
    loadSaved(true)
    const s = getSlayModeState()
    expect(s.open).toBe(true)
    expect(s.session?.tally).toBeNull()
  })

  it('a launch that finds it saved closed closes it', () => {
    openSlayMode()
    loadSaved(false)
    expect(getSlayModeState().open).toBe(false)
    expect(getSlayModeState().session).toBeNull()
  })
})

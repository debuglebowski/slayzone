import { beforeEach, describe, expect, it } from 'vitest'
import { useTabStore } from '@slayzone/tabs-state'
import {
  clearNotNow,
  closeSlayMode,
  getSlayModeState,
  openSlayMode,
  setNotNow,
  setSlayModeState,
  showInSlayMode,
  slayModeShownTaskId
} from './slayModeStore'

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

describe('Not now (N, R): tasks set aside this session', () => {
  beforeEach(() => closeSlayMode())

  it('moves a selection behind previous deferrals in queue order, without duplicates', () => {
    openSlayMode()
    setNotNow('b', true)
    setNotNow('c', true)
    setNotNow(['a', 'b'], true)
    expect(getSlayModeState().notNow).toEqual(['c', 'a', 'b'])
    const before = getSlayModeState().notNow
    setNotNow(['a', 'b'], true)
    expect(getSlayModeState().notNow).toBe(before)
  })

  it('in the order set aside; again: to the back; back in line: gone', () => {
    openSlayMode()
    setNotNow('a', true)
    setNotNow('b', true)
    setNotNow('a', true)
    expect(getSlayModeState().notNow).toEqual(['b', 'a'])
    setNotNow('b', false)
    expect(getSlayModeState().notNow).toEqual(['a'])
  })

  it('R clears them all; a new session starts with none', () => {
    openSlayMode()
    setNotNow('a', true)
    setNotNow('b', true)
    clearNotNow()
    expect(getSlayModeState().notNow).toEqual([])
    setNotNow('c', true)
    closeSlayMode()
    openSlayMode()
    expect(getSlayModeState().notNow).toEqual([])
  })
})

describe('The task Slay Mode shows (⌘⇧N makes a temporary task in its project)', () => {
  beforeEach(() => closeSlayMode())

  it('closed: none', () => {
    setSlayModeState({ currentId: 'a' })
    expect(slayModeShownTaskId()).toBeNull()
  })

  it("open: the queue's task; triaging: triage's", () => {
    openSlayMode()
    setSlayModeState({ currentId: 'a', triageId: 't' })
    expect(slayModeShownTaskId()).toBe('a')
    setSlayModeState({ triaging: true })
    expect(slayModeShownTaskId()).toBe('t')
  })

  it("refining: Refine's; a new session starts out of it, nothing set aside", () => {
    openSlayMode()
    setSlayModeState({ currentId: 'a', refining: 'key', refineId: 'r', refineNotNow: ['x'] })
    expect(slayModeShownTaskId()).toBe('r')
    closeSlayMode()
    openSlayMode()
    expect(getSlayModeState()).toMatchObject({ refining: null, refineNotNow: [] })
  })
})

describe('showInSlayMode: a task to show once it is on the board', () => {
  beforeEach(() => closeSlayMode())

  it('open: asks to show it', () => {
    openSlayMode()
    showInSlayMode('new')
    expect(getSlayModeState().showRequest).toBe('new')
  })

  it('closed: asks nothing', () => {
    showInSlayMode('new')
    expect(getSlayModeState().showRequest).toBeNull()
  })

  it('leaving Slay Mode drops a request not yet shown', () => {
    openSlayMode()
    showInSlayMode('new')
    closeSlayMode()
    expect(getSlayModeState().showRequest).toBeNull()
  })
})

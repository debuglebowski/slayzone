import { describe, expect, test } from 'vitest'
import { ghComputerChoices, ghFallbackNote } from './gh-computer-choice'

describe('ghFallbackNote: why the sync bar names another computer', () => {
  test.each([
    [{ name: 'golden-comet', reason: 'needs-update' }, 'golden-comet needs a SlayZone update'],
    [{ name: 'golden-comet', reason: 'update-pending' }, 'golden-comet has an update pending'],
    [{ name: 'golden-comet', reason: 'signed-out' }, 'gh is not signed in on golden-comet'],
    [{ name: null, reason: 'offline' }, 'your chosen computer is offline']
  ] as const)('%o → %s', (from, note) => {
    expect(ghFallbackNote(from)).toBe(note)
  })

  test('none passed over (or a hub before 0.48): no note', () => {
    expect(ghFallbackNote(null)).toBeNull()
    expect(ghFallbackNote(undefined)).toBeNull()
  })
})

describe('ghComputerChoices: the picker', () => {
  const answer = {
    computers: [
      { id: 'comet', name: 'golden-comet', isDefault: true, state: 'needs-update' as const },
      { id: 'mac', name: 'mac', isDefault: false, state: 'ok' as const },
      { id: 'pc', name: 'work-pc', isDefault: false, state: 'signed-out' as const }
    ],
    chosenId: null,
    automatic: { id: 'mac', name: 'mac', fallbackFrom: null }
  }

  test('automatic first (naming its pick), then each computer with what stops it', () => {
    expect(ghComputerChoices(answer)).toEqual({
      value: 'auto',
      items: [
        { value: 'auto', label: 'Automatic', detail: 'mac' },
        { value: 'comet', label: 'golden-comet', detail: 'default · needs update' },
        { value: 'mac', label: 'mac', detail: null },
        { value: 'pc', label: 'work-pc', detail: 'gh signed out' }
      ]
    })
  })

  test('a chosen computer not connected still shows, as offline', () => {
    const chosen = ghComputerChoices({ ...answer, chosenId: 'old-box' })
    expect(chosen.value).toBe('old-box')
    expect(chosen.items.at(-1)).toEqual({ value: 'old-box', label: 'old-box', detail: 'offline' })
  })

  test('automatic with nothing able to read GitHub', () => {
    expect(ghComputerChoices({ ...answer, automatic: null }).items[0]).toEqual({
      value: 'auto',
      label: 'Automatic',
      detail: 'none can read GitHub'
    })
  })
})

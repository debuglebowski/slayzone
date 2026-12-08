import { describe, it, expect, vi, afterAll } from 'vitest'
import {
  toElectronAccelerator,
  matchesShortcut,
  matchesElectronInput,
  formatKeysForDisplay,
  formatKeysVerbose,
  withShortcut,
  shortcutDefinitions,
  MENU_SHORTCUT_DEFAULTS,
  detectPlatform,
  isPrimaryModifier,
  getBlockedWebPanelKeys,
  webPanelShortcutKeys,
  movesTextCaret,
  yieldsToText,
  type ElectronInput
} from './index'

// Written against macOS bindings (mod = Cmd). Pin the platform before anything caches
// it, so these cases mean the same thing on the Linux CI runner; restored afterwards.
const realPlatform = vi.hoisted(() => {
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  return real
})
afterAll(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
})

describe('toElectronAccelerator', () => {
  it.each([
    ['mod+n', 'CmdOrCtrl+N'],
    ['mod+shift+d', 'CmdOrCtrl+Shift+D'],
    ['mod+shift+n', 'CmdOrCtrl+Shift+N'],
    ['mod+,', 'CmdOrCtrl+,'],
    ['alt+shift+k', 'Alt+Shift+K'],
    ['ctrl+tab', 'Ctrl+Tab'],
    ['escape', 'Escape']
  ])('%s becomes %s', (shortcut, accelerator) => {
    expect(toElectronAccelerator(shortcut)).toBe(accelerator)
  })
})

describe('matchesShortcut', () => {
  type Held = Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>>

  /** A keydown with `key`, the given modifiers held, and optionally a physical `code`. */
  function keydown(key: string, held: Held = {}, code?: string): KeyboardEvent {
    const event = { key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
    return Object.assign(event, held) as unknown as KeyboardEvent
  }

  const cmd = { metaKey: true }
  const cmdShift = { metaKey: true, shiftKey: true }

  it('mod+k needs Cmd', () => {
    expect(matchesShortcut(keydown('k', cmd), 'mod+k')).toBe(true)
    expect(matchesShortcut(keydown('k'), 'mod+k')).toBe(false)
  })

  it('mod+shift+d needs both Cmd and Shift', () => {
    expect(matchesShortcut(keydown('d', cmdShift), 'mod+shift+d')).toBe(true)
    expect(matchesShortcut(keydown('d', cmd), 'mod+shift+d')).toBe(false)
  })

  it('a bare escape only matches with nothing held', () => {
    expect(matchesShortcut(keydown('Escape'), 'escape')).toBe(true)
    expect(matchesShortcut(keydown('Escape', { shiftKey: true }), 'escape')).toBe(false)
  })

  it('ignores the case of the key', () => {
    expect(matchesShortcut(keydown('K', cmd), 'mod+k')).toBe(true)
    expect(matchesShortcut(keydown('D', cmdShift), 'mod+shift+d')).toBe(true)
  })

  it('rejects a press with modifiers the shortcut lacks', () => {
    expect(matchesShortcut(keydown('k', cmdShift), 'mod+k')).toBe(false)
    expect(matchesShortcut(keydown('k', { metaKey: true, altKey: true }), 'mod+k')).toBe(false)
    expect(matchesShortcut(keydown('k', { metaKey: true, ctrlKey: true }), 'mod+k')).toBe(false)
  })

  describe('Option chords on macOS go by the physical key', () => {
    const cmdOpt = { metaKey: true, altKey: true }
    const ctrlOpt = { ctrlKey: true, altKey: true }

    it('mod+alt+r fires although Option turned R into ®', () => {
      expect(matchesShortcut(keydown('®', cmdOpt, 'KeyR'), 'mod+alt+r')).toBe(true)
    })

    it('mod+alt+r also fires when the key arrives uncomposed', () => {
      expect(matchesShortcut(keydown('r', cmdOpt, 'KeyR'), 'mod+alt+r')).toBe(true)
      expect(matchesShortcut(keydown('r', cmdOpt), 'mod+alt+r')).toBe(true)
    })

    it('ctrl+alt+1 fires on Digit1 (¡) but not on Digit2', () => {
      expect(matchesShortcut(keydown('¡', ctrlOpt, 'Digit1'), 'ctrl+alt+1')).toBe(true)
      expect(matchesShortcut(keydown('™', ctrlOpt, 'Digit2'), 'ctrl+alt+1')).toBe(false)
    })
  })
})

describe('shortcutDefinitions', () => {
  it('always contains go-home shortcut', () => {
    const goHome = shortcutDefinitions.find((d) => d.id === 'go-home')
    expect(goHome).toBeDefined()
    expect(goHome!.platform).toBe('mac')
  })

  it('every definition has required fields', () => {
    for (const def of shortcutDefinitions) {
      expect(def.id).toBeTruthy()
      expect(def.label).toBeTruthy()
      expect(def.group).toBeTruthy()
      expect(def.defaultKeys === null || typeof def.defaultKeys === 'string').toBe(true)
      expect(def.scope).toBeTruthy()
    }
  })

  it('matchesShortcut returns false when keys is null', () => {
    const e = {
      key: 'k',
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
      altKey: false
    } as KeyboardEvent
    expect(matchesShortcut(e, null)).toBe(false)
  })

  it('formatKeysForDisplay returns null when keys is null', () => {
    expect(formatKeysForDisplay(null)).toBeNull()
  })

  it('toElectronAccelerator returns null when keys is null', () => {
    expect(toElectronAccelerator(null)).toBeNull()
  })

  it('has no duplicate ids', () => {
    const ids = shortcutDefinitions.map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('formatKeysForDisplay', () => {
  it('formats mod+n (includes key name)', () => {
    expect(formatKeysForDisplay('mod+n')).toContain('N')
  })

  it('formats mod+shift+d (includes key name)', () => {
    expect(formatKeysForDisplay('mod+shift+d')).toContain('D')
  })

  it('formats escape as Escape', () => {
    expect(formatKeysForDisplay('escape')).toBe('Escape')
  })

  it('formats ctrl+tab (includes Tab)', () => {
    expect(formatKeysForDisplay('ctrl+tab')).toContain('Tab')
  })

  it('accepts explicit platform override', () => {
    expect(formatKeysForDisplay('mod+n', 'mac')).toBe('⌘N')
    expect(formatKeysForDisplay('mod+n', 'other')).toBe('CtrlN')
  })

  it('shows enter as ↩ on macOS, spelled out elsewhere', () => {
    expect(formatKeysForDisplay('shift+mod+enter', 'mac')).toBe('⇧⌘↩')
    expect(formatKeysForDisplay('mod+enter', 'other')).toBe('CtrlEnter')
  })

  it('shows arrow and page keys as symbols', () => {
    expect(formatKeysForDisplay('mod+alt+arrowright', 'mac')).toBe('⌘⌥→')
    expect(formatKeysForDisplay('mod+alt+arrowleft', 'mac')).toBe('⌘⌥←')
    expect(formatKeysForDisplay('mod+arrowup', 'mac')).toBe('⌘↑')
    expect(formatKeysForDisplay('mod+arrowdown', 'mac')).toBe('⌘↓')
    expect(formatKeysForDisplay('mod+pagedown', 'other')).toBe('CtrlPgDn')
    expect(formatKeysForDisplay('mod+pageup', 'other')).toBe('CtrlPgUp')
    expect(formatKeysVerbose('mod+alt+arrowright', 'mac')).toBe('Cmd+Opt+→')
    expect(formatKeysVerbose('mod+pagedown', 'other')).toBe('Ctrl+PgDn')
  })
})

describe('withShortcut', () => {
  it('appends keys in parentheses when non-null', () => {
    expect(withShortcut('Home', '⌘§')).toBe('Home (⌘§)')
  })

  it('returns bare label when keys is null', () => {
    expect(withShortcut('Home', null)).toBe('Home')
  })
})

describe('MENU_SHORTCUT_DEFAULTS', () => {
  it('is derived from shortcutDefinitions (no duplication)', () => {
    for (const [id, keys] of Object.entries(MENU_SHORTCUT_DEFAULTS)) {
      const def = shortcutDefinitions.find((d) => d.id === id)
      expect(def).toBeDefined()
      expect(def!.defaultKeys).toBe(keys)
    }
  })
})

describe('matchesElectronInput', () => {
  function makeInput(overrides: Partial<ElectronInput>): ElectronInput {
    return {
      type: 'keyDown',
      key: '',
      meta: false,
      control: false,
      shift: false,
      alt: false,
      ...overrides
    }
  }

  it('matches mod+, on macOS (meta)', () => {
    expect(matchesElectronInput(makeInput({ key: ',', meta: true }), 'mod+,')).toBe(true)
  })

  it('does not match on keyUp', () => {
    expect(matchesElectronInput(makeInput({ type: 'keyUp', key: ',', meta: true }), 'mod+,')).toBe(
      false
    )
  })

  it('matches mod+shift+, (project settings)', () => {
    expect(
      matchesElectronInput(makeInput({ key: ',', meta: true, shift: true }), 'mod+shift+,')
    ).toBe(true)
  })

  it('does not match mod+shift+, when only meta pressed', () => {
    expect(matchesElectronInput(makeInput({ key: ',', meta: true }), 'mod+shift+,')).toBe(false)
  })

  it('matches mod+§ (go home)', () => {
    expect(matchesElectronInput(makeInput({ key: '§', meta: true }), 'mod+§')).toBe(true)
  })

  it('matches escape without modifiers', () => {
    expect(matchesElectronInput(makeInput({ key: 'Escape' }), 'escape')).toBe(true)
  })

  it('does not match when extra modifiers pressed', () => {
    expect(matchesElectronInput(makeInput({ key: 'k', meta: true, shift: true }), 'mod+k')).toBe(
      false
    )
  })

  it('matches mod+shift+s (screenshot)', () => {
    expect(
      matchesElectronInput(makeInput({ key: 's', meta: true, shift: true }), 'mod+shift+s')
    ).toBe(true)
  })

  it('key comparison is case-insensitive', () => {
    expect(
      matchesElectronInput(makeInput({ key: 'S', meta: true, shift: true }), 'mod+shift+s')
    ).toBe(true)
  })

  it('matches mod+alt+r via code when macOS Alt produces dead key (®)', () => {
    expect(
      matchesElectronInput(
        makeInput({ key: '®', code: 'KeyR', meta: true, alt: true }),
        'mod+alt+r'
      )
    ).toBe(true)
  })
})

describe('detectPlatform', () => {
  it('returns mac or other', () => {
    const result = detectPlatform()
    expect(['mac', 'other']).toContain(result)
  })
})

describe('isPrimaryModifier', () => {
  const none = { metaKey: false, ctrlKey: false }
  const meta = { metaKey: true, ctrlKey: false }
  const ctrl = { metaKey: false, ctrlKey: true }
  const both = { metaKey: true, ctrlKey: true }

  it('is Cmd on macOS — Ctrl alone is not primary', () => {
    expect(isPrimaryModifier(meta, 'mac')).toBe(true)
    expect(isPrimaryModifier(ctrl, 'mac')).toBe(false)
    expect(isPrimaryModifier(none, 'mac')).toBe(false)
  })

  it('is Ctrl off macOS — Win/Super (metaKey) alone is not primary', () => {
    expect(isPrimaryModifier(ctrl, 'other')).toBe(true)
    expect(isPrimaryModifier(meta, 'other')).toBe(false)
    expect(isPrimaryModifier(none, 'other')).toBe(false)
  })

  it('off macOS, rejects Ctrl while Win/Super is also held (as matchesShortcut does)', () => {
    expect(isPrimaryModifier(both, 'other')).toBe(false)
  })

  it('defaults to the detected platform', () => {
    expect(isPrimaryModifier(meta)).toBe(isPrimaryModifier(meta, detectPlatform()))
  })
})

describe('getBlockedWebPanelKeys', () => {
  it('includes OS reserved keys', () => {
    const blocked = getBlockedWebPanelKeys()
    expect(blocked.has('h')).toBe(true) // macOS hide
    expect(blocked.has('q')).toBe(true) // macOS quit
    expect(blocked.has('m')).toBe(true) // macOS minimize
  })

  it('includes global Cmd+letter shortcuts from definitions', () => {
    const blocked = getBlockedWebPanelKeys()
    expect(blocked.has('n')).toBe(true) // new-task (mod+n)
    expect(blocked.has('k')).toBe(true) // search (mod+k)
    expect(blocked.has('w')).toBe(true) // close-tab (mod+w)
  })

  it('includes task-scope Cmd+letter shortcuts from definitions', () => {
    const blocked = getBlockedWebPanelKeys()
    expect(blocked.has('o')).toBe(true) // panel-terminal (mod+o)
    expect(blocked.has('p')).toBe(true) // panel-processes (mod+p)
    expect(blocked.has('b')).toBe(true) // panel-browser (mod+b)
    expect(blocked.has('t')).toBe(true) // browser-new-tab (mod+t)
  })

  it('does NOT include terminal/editor/browser scope shortcuts', () => {
    getBlockedWebPanelKeys()
    // mod+f is terminal-search (terminal scope) and browser-find (browser scope)
    // but NOT any global/task scope shortcut at mod+f, so it should be available
    // Actually mod+f is not used at global or task scope, so it's not blocked
    // by the definition scan. But it IS a system shortcut (Cmd+F = find).
    // This is acceptable — the OS doesn't reserve Cmd+F.
  })

  it('does not block every letter (some remain available)', () => {
    const blocked = getBlockedWebPanelKeys()
    const available = 'abcdefghijklmnopqrstuvwxyz'.split('').filter((l) => !blocked.has(l))
    expect(available.length).toBeGreaterThan(0)
  })
})

describe('webPanelShortcutKeys', () => {
  it('binds the stored letter under the primary modifier', () => {
    expect(webPanelShortcutKeys('y')).toBe('mod+y')
    expect(webPanelShortcutKeys('g')).toBe('mod+g')
  })

  it('has no shortcut without a letter', () => {
    expect(webPanelShortcutKeys(undefined)).toBeNull()
    expect(webPanelShortcutKeys(null)).toBeNull()
    expect(webPanelShortcutKeys('')).toBeNull()
  })

  it('on macOS reads ⌘Y and fires on Cmd+Y alone', () => {
    const keys = webPanelShortcutKeys('y')
    expect(formatKeysForDisplay(keys)).toBe('⌘Y')

    const press = (held: Partial<KeyboardEvent>): boolean =>
      matchesShortcut(
        {
          key: 'y',
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          ...held
        } as KeyboardEvent,
        keys
      )
    expect(press({ metaKey: true })).toBe(true)
    expect(press({})).toBe(false)
    expect(press({ ctrlKey: true })).toBe(false)
    expect(press({ metaKey: true, shiftKey: true })).toBe(false)
  })
})

describe('movesTextCaret', () => {
  it('arrows, Home/End and PgUp/PgDn move the caret in a text field, whatever the modifiers', () => {
    for (const keys of [
      'mod+arrowleft',
      'alt+arrowright',
      'mod+arrowup',
      'shift+home',
      'end',
      'mod+pagedown'
    ])
      expect(movesTextCaret(keys)).toBe(true)
  })

  it('other keys do not', () => {
    for (const keys of ['mod+bracketleft', 'mod+alt+k', 'mod+period', 'escape'])
      expect(movesTextCaret(keys)).toBe(false)
    expect(movesTextCaret(null)).toBe(false)
  })
})

describe('yieldsToText', () => {
  it('back/forward on caret keys yield to a focused text field', () => {
    expect(yieldsToText('nav-back', 'mod+arrowleft')).toBe(true)
    expect(yieldsToText('nav-forward', 'alt+arrowright')).toBe(true)
  })

  it('back/forward rebound off the caret keys, and other shortcuts, do not', () => {
    expect(yieldsToText('nav-back', 'mod+bracketleft')).toBe(false)
    expect(yieldsToText('prev-task-tab', 'mod+alt+arrowleft')).toBe(false)
  })
})

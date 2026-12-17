import type { ShortcutScope } from './scope'
import { detectPlatform } from './platform'
import { movesTextCaret } from './accelerator'

export type ShortcutDefinition = {
  id: string
  label: string
  group: string
  /** Default key combo. `null` means no default binding (unbound until user sets one). */
  defaultKeys: string | null
  scope: ShortcutScope
  platform?: 'mac'
  customizable?: boolean // defaults to true
  /**
   * Bound to a key that moves the caret (`movesTextCaret`), it does not fire while a
   * text field, the editor or the terminal has focus — like a browser's ⌘← back.
   * See `yieldsToText`.
   */
  yieldsToText?: boolean
  /**
   * The app takes this key from a focused page (an artifact's frame) even when its binding
   * has no Cmd/Ctrl. Other bare keys (typing, Escape) stay with the page.
   */
  takesFromPages?: boolean
}

export type { ShortcutScope }

/** A default that follows each platform's own convention, picked once at load. */
function perPlatform(keys: { mac: string; other: string }): string {
  return keys[detectPlatform()]
}

export const shortcutDefinitions: ShortcutDefinition[] = [
  // General (global scope)
  { id: 'new-task', label: 'New Task', group: 'General', defaultKeys: 'mod+n', scope: 'global' },
  { id: 'search', label: 'Search', group: 'General', defaultKeys: 'mod+k', scope: 'global' },
  {
    id: 'complete-close-tab',
    label: 'Complete & Close Tab',
    group: 'General',
    defaultKeys: 'mod+shift+d',
    scope: 'global'
  },
  {
    id: 'zen-mode',
    label: 'Zen Mode',
    group: 'General',
    defaultKeys: 'mod+shift+j',
    scope: 'global'
  },
  {
    id: 'sidebar-auto-hide',
    label: 'Sidebar Auto-Hide',
    group: 'General',
    defaultKeys: 'ctrl+period',
    scope: 'global'
  },
  {
    id: 'explode-mode',
    label: 'Explode Mode',
    group: 'General',
    defaultKeys: 'mod+shift+e',
    scope: 'global'
  },
  {
    id: 'exit-zen-explode',
    label: 'Exit Zen / Explode',
    group: 'General',
    defaultKeys: 'escape',
    scope: 'global'
  },
  {
    // Focus out of every panel: single keys then act on the task (A H B D, J K), ⏎ or
    // the key again puts focus back. On Slay Mode: one way, from the task back to its keys
    // (⏎ goes in).
    // Handled ahead of the panels (capture), so it works in a terminal or editor too.
    id: 'unfocus',
    label: 'Unfocus Panels',
    group: 'General',
    defaultKeys: 'shift+escape',
    scope: 'global',
    // Out of an HTML artifact's frame too: the key that always gets you out.
    takesFromPages: true
  },
  {
    id: 'global-agent-panel',
    label: 'Global Agent Panel',
    group: 'General',
    defaultKeys: 'mod+period',
    scope: 'global'
  },
  {
    id: 'agent-status-panel',
    label: 'Agent Status Panel',
    group: 'General',
    defaultKeys: 'mod+shift+period',
    scope: 'global'
  },
  {
    // ⇧⌘S: S for Slay Mode. Until then the Artifacts sidebar's (now ⇧⌘X).
    id: 'slay-mode',
    label: 'Slay Mode',
    group: 'General',
    defaultKeys: 'mod+shift+s',
    scope: 'global'
  },
  {
    id: 'global-settings',
    label: 'Global Settings',
    group: 'General',
    defaultKeys: 'mod+,',
    scope: 'global'
  },
  {
    id: 'project-settings',
    label: 'Project Settings',
    group: 'General',
    defaultKeys: 'mod+shift+,',
    scope: 'global'
  },
  {
    id: 'go-home',
    label: 'Go Home',
    group: 'General',
    defaultKeys: 'mod+§',
    scope: 'global',
    platform: 'mac'
  },
  {
    id: 'reload-browser',
    label: 'Reload Browser',
    group: 'General',
    defaultKeys: 'mod+r',
    scope: 'global',
    customizable: false
  },
  {
    id: 'reload-app',
    label: 'Reload App',
    group: 'General',
    defaultKeys: 'mod+shift+r',
    scope: 'global',
    customizable: false
  },
  {
    id: 'undo',
    label: 'Undo',
    group: 'General',
    defaultKeys: 'mod+z',
    scope: 'global',
    customizable: false
  },
  {
    id: 'redo',
    label: 'Redo',
    group: 'General',
    defaultKeys: 'mod+shift+z',
    scope: 'global',
    customizable: false
  },

  // Slay Mode (while it is open; its own key handler, ahead of the task underneath)
  {
    id: 'slay-mode-prev',
    label: 'Previous Task',
    group: 'Slay Mode',
    defaultKeys: 'mod+bracketleft',
    scope: 'global'
  },
  {
    id: 'slay-mode-next',
    label: 'Next Task',
    group: 'Slay Mode',
    defaultKeys: 'mod+bracketright',
    scope: 'global'
  },
  {
    id: 'slay-mode-open-task',
    label: 'Open Task',
    group: 'Slay Mode',
    defaultKeys: 'mod+shift+o',
    scope: 'global'
  },
  {
    // A line to the Agent panel's task (your orchestrator) without its panel; M on Slay Mode.
    id: 'slay-mode-message',
    label: 'Message Orchestrator',
    group: 'Slay Mode',
    defaultKeys: 'mod+o',
    scope: 'global'
  },

  // Tabs (global scope)
  {
    id: 'close-tab',
    label: 'Close Sub-panel / Tab',
    group: 'Tabs',
    defaultKeys: 'mod+w',
    scope: 'global'
  },
  {
    id: 'close-task',
    label: 'Close Task',
    group: 'Tabs',
    defaultKeys: 'mod+shift+w',
    scope: 'global'
  },
  {
    id: 'switch-tab-1-9',
    label: 'Switch Tab 1–9',
    group: 'Tabs',
    defaultKeys: 'mod+1-9',
    scope: 'global',
    customizable: false
  },
  { id: 'next-tab', label: 'Next Tab', group: 'Tabs', defaultKeys: 'ctrl+tab', scope: 'global' },
  {
    id: 'prev-tab',
    label: 'Previous Tab',
    group: 'Tabs',
    defaultKeys: 'ctrl+shift+tab',
    scope: 'global'
  },
  // Task tab left/right of the active one. macOS: ⌘⌥←/→ (Chrome, Safari, VS Code).
  // Windows/Linux: Ctrl+PgUp/PgDn — Ctrl+Alt+←/→ is the desktop's workspace switch.
  {
    id: 'next-task-tab',
    label: 'Next Task Tab',
    group: 'Tabs',
    defaultKeys: perPlatform({ mac: 'mod+alt+arrowright', other: 'mod+pagedown' }),
    scope: 'global'
  },
  {
    id: 'prev-task-tab',
    label: 'Previous Task Tab',
    group: 'Tabs',
    defaultKeys: perPlatform({ mac: 'mod+alt+arrowleft', other: 'mod+pageup' }),
    scope: 'global'
  },
  // Back / forward through the places the window showed, like a browser: ⌘←/→ on macOS,
  // Alt+←/→ elsewhere. Arrows move the caret in text, so like a browser these don't fire
  // while a text field, the editor or the terminal has focus (`movesTextCaret`).
  {
    id: 'nav-back',
    label: 'Go Back',
    group: 'Tabs',
    yieldsToText: true,
    defaultKeys: perPlatform({ mac: 'mod+arrowleft', other: 'alt+arrowleft' }),
    scope: 'global'
  },
  {
    id: 'nav-forward',
    label: 'Go Forward',
    group: 'Tabs',
    yieldsToText: true,
    defaultKeys: perPlatform({ mac: 'mod+arrowright', other: 'alt+arrowright' }),
    scope: 'global'
  },
  {
    id: 'reopen-closed-tab',
    label: 'Reopen Closed Tab',
    group: 'Tabs',
    defaultKeys: 'mod+shift+t',
    scope: 'global'
  },
  {
    id: 'new-temp-task',
    label: 'New Temporary Task',
    group: 'Tabs',
    defaultKeys: 'mod+shift+n',
    scope: 'global'
  },
  {
    id: 'sync-session-id',
    label: 'Sync Detected Session ID',
    group: 'General',
    defaultKeys: 'mod+shift+u',
    scope: 'global'
  },
  {
    id: 'switch-project-1-9',
    label: 'Switch Project 1–9',
    group: 'Tabs',
    defaultKeys: 'mod+shift+1-9',
    scope: 'global',
    customizable: false
  },
  // Sidebar spaces, in switcher order. macOS: ⌃1–9 (⌘1–9 is tab switching).
  // Windows/Linux: Alt+1–9 — there `mod` IS Ctrl, so Ctrl+1–9 is taken by tab switching.
  {
    id: 'switch-space-1-9',
    label: 'Switch Sidebar Space 1–9',
    group: 'General',
    defaultKeys: perPlatform({ mac: 'ctrl+1-9', other: 'alt+1-9' }),
    scope: 'global',
    customizable: false
  },
  {
    id: 'toggle-project-tabs',
    label: 'Project-Scoped Tabs',
    group: 'Tabs',
    defaultKeys: 'mod+shift+h',
    scope: 'global'
  },

  // Task Panels (task scope)
  {
    id: 'panel-terminal',
    label: 'Terminal',
    group: 'Task Panels',
    defaultKeys: 'mod+o',
    scope: 'task'
  },
  {
    id: 'panel-browser',
    label: 'Browser',
    group: 'Task Panels',
    defaultKeys: 'mod+b',
    scope: 'task'
  },
  {
    id: 'browser-new-tab',
    label: 'New Browser Tab',
    group: 'Task Panels',
    defaultKeys: 'mod+t',
    scope: 'task'
  },
  {
    id: 'panel-editor',
    label: 'Editor',
    group: 'Task Panels',
    defaultKeys: 'mod+e',
    scope: 'task'
  },
  { id: 'panel-git', label: 'Git', group: 'Task Panels', defaultKeys: 'mod+g', scope: 'task' },
  {
    id: 'panel-git-diff',
    label: 'Git Diff',
    group: 'Task Panels',
    defaultKeys: 'mod+shift+g',
    scope: 'task'
  },
  {
    id: 'panel-settings',
    label: 'Settings',
    group: 'Task Panels',
    defaultKeys: 'mod+j',
    scope: 'task'
  },
  {
    id: 'task-computer',
    label: 'Switch computer',
    group: 'Task Panels',
    defaultKeys: 'mod+shift+m',
    scope: 'task'
  },
  {
    id: 'panel-processes',
    label: 'Processes',
    group: 'Task Panels',
    defaultKeys: 'mod+p',
    scope: 'task'
  },
  { id: 'panel-tests', label: 'Tests', group: 'Task Panels', defaultKeys: 'mod+u', scope: 'task' },
  {
    id: 'panel-artifacts',
    label: 'Artifacts',
    group: 'Task Panels',
    defaultKeys: 'mod+shift+a',
    scope: 'task'
  },
  {
    id: 'panel-automations',
    label: 'Automations',
    group: 'Task Panels',
    defaultKeys: 'mod+y',
    scope: 'task'
  },
  // Task layouts 1–9, in Layout-menu order (the enabled ones). ⌃⌥ everywhere: ⌃ / Alt
  // + digit switches sidebar spaces, mod + digit switches tabs, and ⌥ + digit types
  // characters in a terminal on macOS (docs/plans/panel-model.md open question 3).
  ...Array.from(
    { length: 9 },
    (_, i): ShortcutDefinition => ({
      id: `switch-layout-${i + 1}`,
      label: `Switch to Layout ${i + 1}`,
      group: 'Layouts',
      defaultKeys: `ctrl+alt+${i + 1}`,
      scope: 'task'
    })
  ),
  {
    id: 'editor-search',
    label: 'Editor Search',
    group: 'Task Panels',
    defaultKeys: 'mod+shift+f',
    scope: 'task'
  },
  {
    id: 'browser-element-picker',
    label: 'Element Picker',
    group: 'Task Panels',
    defaultKeys: 'mod+shift+l',
    scope: 'task'
  },

  // Terminal (terminal scope)
  {
    id: 'terminal-inject-title',
    label: 'Inject Title',
    group: 'Terminal',
    defaultKeys: 'mod+i',
    scope: 'terminal'
  },
  {
    id: 'terminal-inject-desc',
    label: 'Inject Description',
    group: 'Terminal',
    defaultKeys: 'mod+shift+i',
    scope: 'terminal'
  },
  {
    id: 'terminal-screenshot',
    label: 'Screenshot',
    group: 'Terminal',
    defaultKeys: 'mod+shift+y',
    scope: 'terminal'
  },
  {
    id: 'terminal-search',
    label: 'Search',
    group: 'Terminal',
    defaultKeys: 'mod+f',
    scope: 'terminal'
  },
  {
    id: 'terminal-clear',
    label: 'Clear Buffer',
    group: 'Terminal',
    defaultKeys: 'mod+shift+k',
    scope: 'terminal'
  },
  {
    id: 'terminal-new-group',
    label: 'New Group',
    group: 'Terminal',
    defaultKeys: null,
    scope: 'terminal'
  },
  {
    id: 'terminal-split',
    label: 'Split',
    group: 'Terminal',
    defaultKeys: 'mod+d',
    scope: 'terminal'
  },
  {
    id: 'terminal-restart',
    label: 'Restart',
    group: 'Terminal',
    defaultKeys: 'mod+alt+r',
    scope: 'terminal'
  },

  // Browser (task scope)
  {
    id: 'browser-focus-url',
    label: 'Focus URL Bar',
    group: 'Task Panels',
    defaultKeys: 'mod+l',
    scope: 'task'
  },

  // Editor (editor scope — beats task-scope Cmd+S)
  { id: 'editor-save', label: 'Save File', group: 'Editor', defaultKeys: 'mod+s', scope: 'editor' },

  {
    id: 'artifacts-toggle-sidebar',
    label: 'Toggle Artifacts Sidebar',
    group: 'Artifacts',
    // ⇧⌘S went to Slay Mode.
    defaultKeys: 'mod+shift+x',
    scope: 'task'
  },

  // Optional extensions have no global key reservation. Both can be bound
  // without displacing the existing Artifacts sidebar or element picker keys.
  {
    id: 'browser-open-1password',
    label: 'Open 1Password',
    group: 'Browser',
    defaultKeys: null,
    scope: 'browser'
  },
  {
    id: 'browser-open-superhuman',
    label: 'Open Superhuman Mail',
    group: 'Browser',
    defaultKeys: null,
    scope: 'browser'
  },
  // Browser (browser scope — beats task-scope Cmd+G/F)
  {
    id: 'browser-find',
    label: 'Find in Page',
    group: 'Browser',
    defaultKeys: 'mod+f',
    scope: 'browser'
  },
  {
    id: 'browser-find-next',
    label: 'Find Next',
    group: 'Browser',
    defaultKeys: 'mod+g',
    scope: 'browser'
  },
  {
    id: 'browser-find-prev',
    label: 'Find Previous',
    group: 'Browser',
    defaultKeys: 'mod+shift+g',
    scope: 'browser'
  },
  {
    id: 'browser-escape',
    label: 'Cancel / Close Find',
    group: 'Browser',
    defaultKeys: 'escape',
    scope: 'browser'
  },
  {
    id: 'browser-scroll-top',
    label: 'Scroll to Top',
    group: 'Browser',
    defaultKeys: 'mod+arrowup',
    scope: 'browser'
  },
  {
    id: 'browser-scroll-bottom',
    label: 'Scroll to Bottom',
    group: 'Browser',
    defaultKeys: 'mod+arrowdown',
    scope: 'browser'
  },

  // Terminal additions (terminal scope)
  {
    id: 'terminal-search-close',
    label: 'Close Search',
    group: 'Terminal',
    defaultKeys: 'escape',
    scope: 'terminal'
  }
]

/**
 * Whether shortcut `id`, bound to `keys`, leaves the keys to a focused text field, the
 * editor or the terminal (`ShortcutDefinition.yieldsToText`). Only when the binding moves
 * the caret: back/forward rebound to ⌘[ fires everywhere again.
 */
export function yieldsToText(id: string, keys: string | null): boolean {
  return (
    shortcutDefinitions.some((d) => d.id === id && d.yieldsToText === true) && movesTextCaret(keys)
  )
}

/** Legacy shortcut IDs renamed; user overrides under the old id should be
 *  rewritten to the new id on load so customizations are preserved. */
export const SHORTCUT_ID_RENAMES: { from: string; to: string }[] = [
  { from: 'agent-panel', to: 'global-agent-panel' },
  // SuperSlay became Slay Mode.
  { from: 'superslay', to: 'slay-mode' },
  { from: 'superslay-prev', to: 'slay-mode-prev' },
  { from: 'superslay-next', to: 'slay-mode-next' },
  { from: 'superslay-open-task', to: 'slay-mode-open-task' },
  { from: 'superslay-message', to: 'slay-mode-message' }
]

/** Legacy default key combos that should be cleared from user overrides on load,
 *  so users pick up the new default after a rebind. Append an entry on every
 *  default swap — pair with the new `defaultKeys` value above. */
export const SHORTCUT_DEFAULT_MIGRATIONS: { id: string; oldDefault: string }[] = [
  { id: 'zen-mode', oldDefault: 'mod+j' }, // moved to mod+shift+j
  { id: 'panel-settings', oldDefault: 'mod+s' }, // moved to mod+j
  { id: 'global-agent-panel', oldDefault: 'mod+.' }, // dot→period (react-hotkeys-hook v5 e.code matching)
  { id: 'agent-status-panel', oldDefault: 'ctrl+.' }, // moved to mod+shift+period
  { id: 'agent-status-panel', oldDefault: 'mod+shift+.' }, // dot→period
  { id: 'sidebar-auto-hide', oldDefault: 'ctrl+.' } // dot→period
]

/** Shortcut IDs that are driven by Electron native menu accelerators. */
const MENU_SHORTCUT_IDS = [
  'global-settings',
  'project-settings',
  'new-temp-task',
  'close-tab',
  'close-task',
  'sync-session-id'
] as const

/** Default keys for menu-driven shortcuts, derived from shortcutDefinitions.
 *  Menu shortcuts must always have a default binding — definitions are validated at module load. */
export const MENU_SHORTCUT_DEFAULTS: Record<string, string> = Object.fromEntries(
  shortcutDefinitions
    .filter((d) => (MENU_SHORTCUT_IDS as readonly string[]).includes(d.id))
    .map((d) => {
      if (d.defaultKeys === null) {
        throw new Error(`Menu shortcut "${d.id}" must have a non-null defaultKeys`)
      }
      return [d.id, d.defaultKeys]
    })
)

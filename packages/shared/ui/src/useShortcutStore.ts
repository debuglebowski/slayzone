import { create } from 'zustand'
import {
  normalizeShortcutOverrides,
  resolveShortcutKeys,
  shortcutDefinitions,
  type ShortcutDefinition,
  type ShortcutOverrides,
  type ShortcutScope
} from '@slayzone/shortcuts'

/**
 * Where the overrides live. The host app supplies one at boot (this package knows
 * no transport): `load` returns the stored map or null, `save` writes the whole map,
 * and `onChanged`, when present, reports a map another window wrote.
 */
export interface ShortcutBackend {
  load: () => Promise<ShortcutOverrides | null>
  save: (overrides: ShortcutOverrides, opts?: { userEdit?: boolean }) => Promise<void>
  onChanged?: (listener: (overrides: ShortcutOverrides) => void) => () => void
}

interface ShortcutStoreState {
  /** Shortcut id → its combo, or `null` when the user unbound it. */
  overrides: Record<string, string | null>
  /** The shortcuts dialog is capturing a combo: every app shortcut stays inert. */
  isRecording: boolean
  /** `load` has finished (whether or not anything was stored). */
  loaded: boolean
  load: () => Promise<void>
  getKeys: (id: string) => string | null
  findConflict: (keys: string, scope: ShortcutScope) => ShortcutDefinition | undefined
  findShadow: (keys: string, scope: ShortcutScope) => ShortcutDefinition | undefined
  setOverride: (id: string, keys: string | null) => Promise<void>
  batchSetOverrides: (entries: Record<string, string | null>) => Promise<void>
  resetAll: () => Promise<void>
  setRecording: (recording: boolean) => void
}

/** Until a host injects a backend, nothing is stored and writes go nowhere. */
const detachedBackend: ShortcutBackend = {
  load: async () => null,
  save: () => Promise.resolve()
}

let backend: ShortcutBackend = detachedBackend
let stopListening: (() => void) | undefined

/** Scopes that belong to one focused component; they are never active together. */
const COMPONENT_SCOPES: ReadonlySet<ShortcutScope> = new Set(['editor', 'terminal', 'browser'])

/** Whether a binding in `a` and one in `b` can both be live, so one hides the other. */
function scopesOverlap(a: ShortcutScope, b: ShortcutScope): boolean {
  return !(COMPONENT_SCOPES.has(a) && COMPONENT_SCOPES.has(b))
}

export const useShortcutStore = create<ShortcutStoreState>()((set, get) => {
  /** A user edit: show `next` at once, then persist the whole map. */
  const commit = (next: Record<string, string | null>): Promise<void> => {
    set({ overrides: next })
    return backend.save(next, { userEdit: true })
  }

  /** The first registry entry passing `accept` whose effective combo is `keys`. */
  const firstBoundTo = (
    keys: string,
    accept: (def: ShortcutDefinition) => boolean
  ): ShortcutDefinition | undefined => {
    const { overrides } = get()
    return shortcutDefinitions.find(
      (def) => accept(def) && resolveShortcutKeys(overrides, def.id) === keys
    )
  }

  return {
    overrides: {},
    isRecording: false,
    loaded: false,

    load: async () => {
      const stored = await Promise.resolve()
        .then(() => backend.load())
        .catch(() => null)
      const { overrides, changed } = normalizeShortcutOverrides(stored)
      // Write the brought-up-to-date map back once, so the rewrite isn't redone each
      // boot. Not a user edit; a failed write just retries next load.
      if (changed) await backend.save(overrides, { userEdit: false }).catch(() => undefined)
      set({ overrides, loaded: true })
    },

    // Any override, even a raw legacy '', beats the default (see resolveShortcutKeys).
    getKeys: (id) => resolveShortcutKeys(get().overrides, id),

    findConflict: (keys, scope) => firstBoundTo(keys, (def) => def.scope === scope),

    findShadow: (keys, scope) =>
      firstBoundTo(keys, (def) => def.scope !== scope && scopesOverlap(def.scope, scope)),

    setOverride: (id, keys) => commit({ ...get().overrides, [id]: keys }),

    batchSetOverrides: (entries) => commit({ ...get().overrides, ...entries }),

    resetAll: () => commit({}),

    setRecording: (recording) => set({ isRecording: recording })
  }
})

/**
 * Install the persistence backend. Replaces any earlier one, including its change
 * subscription; maps the new backend reports from other windows are adopted
 * (normalised) without being saved back.
 */
export function setShortcutBackend(b: ShortcutBackend): void {
  stopListening?.()
  stopListening = undefined
  backend = b
  stopListening = b.onChanged?.((incoming) => {
    useShortcutStore.setState({ overrides: normalizeShortcutOverrides(incoming).overrides })
  })
}

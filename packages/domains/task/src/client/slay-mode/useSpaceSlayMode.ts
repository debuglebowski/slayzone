import {
  customizeSlayMode,
  followSidebar,
  ownSlayModeRules,
  useTabStore,
  type SlayModeSettings,
  type Space
} from '@slayzone/tabs-state'

type Rules = Pick<SlayModeSettings, 'conditions' | 'sorts'>

/** What Slay Mode takes in a space: the tasks its sidebar shows, or by rules of its own. */
export type SpaceSlayModeChoice = 'sidebar' | 'custom'
export const SPACE_SLAY_MODE_CHOICES: ReadonlyArray<{ key: SpaceSlayModeChoice; label: string }> = [
  { key: 'sidebar', label: 'Same as sidebar' },
  { key: 'custom', label: 'Customize' }
]

/** A space's Slay Mode rules and their edits; `settings`: what customizing starts from. */
export function useSpaceSlayMode(
  space: Space | null,
  settings: Rules
): {
  /** Its own rules; null: same as its sidebar. */
  own: Rules | null
  choose: (choice: SpaceSlayModeChoice) => void
  /** Change its own rules, from the newest ones. */
  edit: (change: (current: Rules) => Partial<Rules>) => void
} {
  const set = useTabStore.getState().setSpaceSlayMode
  const own = ownSlayModeRules(space)
  return {
    own,
    choose: (choice) => {
      if (!space) return
      set(space.id, (s) =>
        choice === 'custom'
          ? customizeSlayMode(s, settings)
          : s.slayMode && followSidebar(s.slayMode)
      )
    },
    edit: (change) => {
      if (!space) return
      set(space.id, (s) => s.slayMode && { ...s.slayMode, ...change(s.slayMode) })
    }
  }
}

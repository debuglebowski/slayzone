import { use } from 'react'
import type { Space } from '@slayzone/tabs-state'
import { useClientSettings } from '@slayzone/transport/client'
import { AddCondition, AddSort, ConditionBuilder, SortRules, useConditionEditor } from '../rules'
import { useSlayModeRuleFields } from './slayModeRuleFields'
import { Choice, Line } from './SlayModeSettingsParts'
import { SlayModeBoardContext, type SlayModeBoard } from './useSlayModeData'
import { useSlayModeSettings } from './useSlayModeSettings'
import { SPACE_SLAY_MODE_CHOICES, useSpaceSlayMode } from './useSpaceSlayMode'

const NO_BOARD: SlayModeBoard = { tasks: [], projects: [] }

/**
 * A space's Slay Mode setting, in its settings: the same tasks as its sidebar, or its own
 * conditions and order. Not there while Slay Mode is off (Settings › Labs).
 */
export function SpaceSlayModeSettings({ space }: { space: Space }): React.JSX.Element | null {
  const enabled = useClientSettings()?.labs.slayMode
  return enabled ? <SpaceSlayModeSettingsOn space={space} /> : null
}

function SpaceSlayModeSettingsOn({ space }: { space: Space }): React.JSX.Element {
  const board = use(SlayModeBoardContext) ?? NO_BOARD
  const { settings, loaded } = useSlayModeSettings()
  const { own, choose, edit } = useSpaceSlayMode(space, settings)
  const { conditionFields, sortFields } = useSlayModeRuleFields(board)
  const { conditions, sorts } = own ?? settings
  const editor = useConditionEditor(
    conditions,
    (change) => edit((r) => ({ conditions: change(r.conditions) })),
    conditionFields
  )
  const editSorts = (change: (current: typeof sorts) => typeof sorts): void =>
    edit((r) => ({ sorts: change(r.sorts) }))
  return (
    <div className="space-y-3 border-t border-border pt-3" data-testid="space-slay-mode">
      <Line label="Slay Mode">
        <Choice
          value={own ? 'custom' : 'sidebar'}
          options={SPACE_SLAY_MODE_CHOICES}
          // Customizing starts from the settings: not before they are read.
          onChange={(choice) => loaded && choose(choice)}
          testId="space-slay-mode-choice"
        />
      </Line>
      {own && (
        <>
          <div data-testid="space-slay-mode-take">
            <div className="flex h-8 items-center justify-between gap-2">
              <span className="text-[13px] font-semibold">Take tasks where</span>
              {conditions.items.length > 0 && <AddCondition editor={editor} />}
            </div>
            <ConditionBuilder editor={editor} />
          </div>
          <div data-testid="space-slay-mode-order">
            <div className="flex h-8 items-center justify-between gap-2">
              <span className="text-[13px] font-semibold">Order</span>
              <AddSort value={sorts} onChange={editSorts} fields={sortFields} />
            </div>
            <SortRules value={sorts} onChange={editSorts} fields={sortFields} />
          </div>
        </>
      )}
    </div>
  )
}

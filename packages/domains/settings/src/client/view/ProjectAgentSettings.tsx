import { agentModeLabel, cn } from '@slayzone/ui'
import { useAgents } from '@slayzone/terminal'
import {
  AGENT_STARTUP_SETTING,
  CHAT_SUPPORTED_MODES,
  chatModesForMode,
  chatProviderForMode,
  defaultChatModeForMode,
  defaultChatModeSettingKey
} from '@slayzone/terminal-contracts'
import { ProjectOverrideRow, type OverrideOption } from './ProjectOverrideRow'
import { DefaultAgentPicker } from '../tabs/DefaultAgentPicker'
import { ProjectComposerSuggestions } from './ProjectComposerSuggestions'

const STARTUP_OPTIONS: OverrideOption[] = [
  { value: 'manual', label: 'Manual' },
  { value: 'auto', label: 'Auto' },
  { value: 'instant', label: 'Instant' }
]

/**
 * A project's Agents tab: hub settings it may set for itself
 * (plans/settings-by-scope.md, phase 3), one {@link ProjectOverrideRow} each.
 * Renders inside the project's hub scope.
 */
export function ProjectAgentSettings({ projectId }: { projectId: string }) {
  const { modes } = useAgents()
  return (
    <div className="space-y-6" data-testid="project-agent-settings">
      <p className="text-sm text-muted-foreground">
        These start from this project's hub. Override one to use a different value for this project
        only.
      </p>
      <div className="divide-y rounded-lg border">
        <ProjectOverrideRow
          projectId={projectId}
          settingKey="default_agent_id"
          label="Default agent"
          help="Which agent new tasks in this project start with."
          fallback="claude-code"
          control={({ value, own, label, onChange }) => (
            <DefaultAgentPicker
              value={value}
              onChange={onChange}
              modes={modes}
              disabled={!own}
              triggerClassName={cn(
                'w-full max-w-none',
                !own && 'border-dashed text-muted-foreground'
              )}
              testId="override-select"
              ariaLabel={label}
            />
          )}
        />
        <ProjectOverrideRow
          projectId={projectId}
          settingKey={AGENT_STARTUP_SETTING}
          label="Agent startup"
          help="When an agent starts after you open its task."
          options={STARTUP_OPTIONS}
          fallback="auto"
        />
        {CHAT_SUPPORTED_MODES.map((mode) => (
          <ProjectOverrideRow
            key={mode}
            projectId={projectId}
            settingKey={defaultChatModeSettingKey(mode)}
            label={`Chat permission · ${chatProviderForMode(mode).agent}`}
            help="For chat tasks that have not picked a mode."
            options={chatModesForMode(mode).map((m) => ({ value: m, label: agentModeLabel(m) }))}
            fallback={defaultChatModeForMode(mode)}
          />
        ))}
        <ProjectComposerSuggestions projectId={projectId} />
      </div>
    </div>
  )
}

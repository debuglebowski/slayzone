import { agentModeLabel } from '@slayzone/ui'
import { getModeLabel, getVisibleModes, useAgents } from '@slayzone/terminal'
import {
  AGENT_REPORT_ENFORCEMENT_SETTING,
  AGENT_STARTUP_SETTING,
  chatModesForMode,
  defaultChatModeForMode,
  defaultChatModeSettingKey
} from '@slayzone/terminal-contracts'
import { ON_OFF_OPTIONS, ProjectOverrideRow, type OverrideOption } from './ProjectOverrideRow'
import { ReportEnforcementDescription } from '../tabs/panels-settings/AgentHubSettings'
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
  const agentOptions: OverrideOption[] = getVisibleModes(modes, '').map((m) => ({
    value: m.id,
    label: getModeLabel(m)
  }))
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
          options={agentOptions}
          fallback="claude-code"
        />
        <ProjectOverrideRow
          projectId={projectId}
          settingKey={AGENT_STARTUP_SETTING}
          label="Agent startup"
          help="When an agent starts after you open its task."
          options={STARTUP_OPTIONS}
          fallback="auto"
        />
        <ProjectOverrideRow
          projectId={projectId}
          settingKey={AGENT_REPORT_ENFORCEMENT_SETTING}
          label="Report enforcement"
          help={<ReportEnforcementDescription />}
          options={ON_OFF_OPTIONS}
          fallback="0"
        />
        {(['claude-chat', 'codex-chat'] as const).map((mode) => (
          <ProjectOverrideRow
            key={mode}
            projectId={projectId}
            settingKey={defaultChatModeSettingKey(mode)}
            label={`Chat permission · ${mode === 'claude-chat' ? 'Claude' : 'Codex'}`}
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

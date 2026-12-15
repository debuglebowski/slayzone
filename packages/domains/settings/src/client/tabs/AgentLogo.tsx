import { MODE_ICONS } from '@slayzone/task-terminals'
import { cn } from '@slayzone/ui'
import type { AgentDefinition, AgentId } from '@slayzone/terminal-contracts'

/**
 * An agent's provider logo on a tile: the one the terminal tab bar shows, by the
 * agent's id, else by its type (a CCS profile is `claude-code`, a duplicate keeps
 * its source's type); an agent with no logo gets its label's first letter.
 */
export function AgentLogo({
  mode,
  className
}: {
  mode: Pick<AgentDefinition, 'id' | 'type' | 'label'>
  className?: string
}) {
  const Icon = MODE_ICONS[mode.id as AgentId] ?? MODE_ICONS[mode.type as AgentId]
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-sm font-semibold text-foreground',
        className
      )}
      aria-hidden="true"
    >
      {Icon ? <Icon className="size-[55%]" /> : mode.label.charAt(0).toUpperCase()}
    </span>
  )
}

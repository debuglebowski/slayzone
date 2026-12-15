import { Command } from 'commander'
import { apiDelete, apiGet, apiPut } from '../api'

interface DefaultAgentView {
  value: string | null
  source: 'project' | 'hub' | 'default'
  locked: boolean
  kind: 'agent' | 'random'
  agentId?: string
  pool?: string[]
}

/**
 * The stored value for `slay settings default-agent set <agent|random> [--pool]`:
 * an agent id, or `random:<ids>` (the format `default_agent_id` holds; the hub
 * validates it). Throws on a combination that means nothing.
 */
export function defaultAgentValueFromArgs(agent: string, pool?: string): string {
  const ids = (pool ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
  if (agent === 'random') {
    if (ids.length === 0) {
      throw new Error('random needs --pool with at least one agent, e.g. --pool claude-code,codex')
    }
    return `random:${ids.join(',')}`
  }
  if (pool !== undefined) throw new Error('--pool only goes with random')
  return agent
}

/** One line: what new tasks get, and where the value comes from. */
export function describeDefaultAgent(view: DefaultAgentView): string {
  const what =
    view.kind === 'random'
      ? `random, one of: ${(view.pool ?? []).join(', ')}`
      : (view.agentId ?? 'claude-code')
  const from =
    view.source === 'project'
      ? "project's own"
      : view.source === 'hub'
        ? 'from hub'
        : 'built-in default'
  return `${what}  (${from}${view.locked ? ', locked by hub' : ''})`
}

function print(view: DefaultAgentView, json: boolean | undefined): void {
  if (json) console.log(JSON.stringify(view, null, 2))
  else console.log(`Default agent: ${describeDefaultAgent(view)}`)
}

export function settingsCommand(): Command {
  const cmd = new Command('settings')
    .description('Read and change hub and project settings')
    .showSuggestionAfterError(true)
    .showHelpAfterError(true)

  const agent = new Command('default-agent').description(
    'The agent new tasks start with when none is chosen: one agent, or random from a pool'
  )

  // slay settings default-agent get [--project p]
  agent
    .command('get')
    .description("Show it: the hub's, or with --project the value that applies there")
    .option('--project <name|id>', "A project's value (its own, else the hub's)")
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const query = opts.project ? `?project=${encodeURIComponent(opts.project)}` : ''
      const { data } = await apiGet<{ ok: true; data: DefaultAgentView }>(
        `/api/settings/default-agent${query}`
      )
      print(data, opts.json)
    })

  // slay settings default-agent set <agent|random> [--pool a,b] [--project p]
  agent
    .command('set <agent>')
    .description(
      "Set it: an agent id (claude-code, codex, claude-chat, …) or 'random' with --pool. Without --project: the hub's (needs a hub admin)"
    )
    .option('--pool <ids>', "With 'random': comma-separated agent ids, picked with equal odds")
    .option('--project <name|id>', "Set this project's own value instead of the hub's")
    .option('--json', 'Output as JSON')
    .action(async (agentArg: string, opts) => {
      let value: string
      try {
        value = defaultAgentValueFromArgs(agentArg, opts.pool)
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err))
        process.exit(1)
      }
      const path = opts.project
        ? `/api/projects/${encodeURIComponent(opts.project)}/default-agent`
        : '/api/settings/default-agent'
      const { data } = await apiPut<{ ok: true; data: DefaultAgentView }>(path, { value })
      print(data, opts.json)
    })

  // slay settings default-agent reset --project p
  agent
    .command('reset')
    .description("Drop a project's own value: it takes the hub's again")
    .requiredOption('--project <name|id>', 'The project')
    .option('--json', 'Output as JSON')
    .action(async (opts) => {
      const { data } = await apiDelete<{ ok: true; data: DefaultAgentView }>(
        `/api/projects/${encodeURIComponent(opts.project)}/default-agent`
      )
      print(data, opts.json)
    })

  cmd.addCommand(agent)
  return cmd
}

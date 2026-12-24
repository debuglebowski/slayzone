import { Command } from 'commander'
import { apiDelete, apiGet, apiPut } from '../api'

interface DefaultAgentView {
  value: string | null
  source: 'project' | 'hub' | 'default'
  locked: boolean
  kind: 'agent' | 'random'
  agentId?: string
  pool?: string[]
  odds?: 'limits' | 'equal'
  skipAt?: number | null
}

/**
 * The stored value for `slay settings default-agent set <agent|random>`: an
 * agent id, or `random:<ids>[;odds=…][;skip=…]` (the format `default_agent_id` holds;
 * the hub validates it). Throws on a combination that means nothing.
 */
export function defaultAgentValueFromArgs(
  agent: string,
  pool?: string,
  rules: { odds?: string; skipAt?: string } = {}
): string {
  const ids = (pool ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
  if (agent === 'random') {
    if (ids.length === 0) {
      throw new Error('random needs --pool with at least one agent, e.g. --pool claude-code,codex')
    }
    return [
      `random:${ids.join(',')}`,
      ...(rules.odds === undefined ? [] : [`odds=${rules.odds}`]),
      ...(rules.skipAt === undefined ? [] : [`skip=${rules.skipAt.replace(/%$/, '')}`])
    ].join(';')
  }
  const extra = [
    ...(pool === undefined ? [] : ['--pool']),
    ...(rules.odds === undefined ? [] : ['--odds']),
    ...(rules.skipAt === undefined ? [] : ['--skip-at'])
  ]
  if (extra.length > 0) throw new Error(`${extra[0]} only goes with random`)
  return agent
}

/** How a random pool picks, or nothing for a hub too old to say. */
function describeRules({ odds, skipAt }: DefaultAgentView): string {
  if (odds === undefined) return ''
  const skip = skipAt == null ? '' : `, skipping agents at ${skipAt}% of a limit`
  return `; ${odds === 'equal' ? 'equal odds' : 'more often the ones with more limit left'}${skip}`
}

/** One line: what new tasks get, and where the value comes from. */
export function describeDefaultAgent(view: DefaultAgentView): string {
  const what =
    view.kind === 'random'
      ? `random, one of: ${(view.pool ?? []).join(', ')}${describeRules(view)}`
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

  // slay settings default-agent set <agent|random> [--pool a,b] [--odds o] [--skip-at n] [--project p]
  agent
    .command('set <agent>')
    .description(
      "Set it: an agent id (claude-code, codex, claude-chat, …) or 'random' with --pool. Without --project: the hub's (needs a hub admin)"
    )
    .option('--pool <ids>', "With 'random': comma-separated agent ids to pick from")
    .option(
      '--odds <limits|equal>',
      "With 'random': limits = more often an agent with more of its usage limit left (default), equal = same odds"
    )
    .option(
      '--skip-at <percent|off>',
      "With 'random': do not pick an agent that has used this much of a limit (default 95)"
    )
    .option('--project <name|id>', "Set this project's own value instead of the hub's")
    .option('--json', 'Output as JSON')
    .action(async (agentArg: string, opts) => {
      let value: string
      try {
        value = defaultAgentValueFromArgs(agentArg, opts.pool, opts)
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

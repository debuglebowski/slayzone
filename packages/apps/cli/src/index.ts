import { hasTransferDestination } from './commands/transfers'
declare const __APP_VERSION__: string

// (Removed: a filter that suppressed the `node:sqlite` ExperimentalWarning on
// every invocation. The CLI no longer imports `node:sqlite` at all — it reaches
// every piece of state over the hub's REST surface — so there is no warning left
// to hide, and Node's warning channel is back to its default behavior.)

import { Command } from 'commander'
import { discoverHubs, findHub } from '@slayzone/platform/hub-discovery'
import { readBootstrapOwner } from '@slayzone/platform/hub-owner-file'
import { setHubOverride } from './hub-config'
import { tasksCommand } from './commands/tasks'
import { projectsCommand } from './commands/projects'
import { processesCommand } from './commands/processes'
import { completionsCommand } from './commands/completions'
import { initCommand } from './commands/init'
import { ptyCommand } from './commands/pty'
import { chatCommand } from './commands/chat'
import { agentCommand } from './commands/agent'
import { reportCommand } from './commands/report'
import { viewsCommand } from './commands/views'
import { tagsCommand } from './commands/tags'
import { templatesCommand } from './commands/templates'
import { automationsCommand } from './commands/automations'
import { panelsCommand } from './commands/panels'
import { hubCommand } from './commands/hub'
import { computerCommand } from './commands/computer'
import { updateCommand } from './commands/update'

const program = new Command()
  .enablePositionalOptions()
  .name('slay')
  .description('SlayZone CLI')
  .version(__APP_VERSION__)
  .option('--dev', 'Use development database (slayzone.dev.data.sqlite)')
  .option('--hub <name|port>', 'Target a specific hub on this machine (see `slay hub ls`)')
  .showSuggestionAfterError(true)
  .showHelpAfterError(true)
  // Async on purpose: resolving `--hub` probes the machine's hubs. Commander
  // promise-chains lifecycle hooks under parseAsync, so the action waits for it.
  .hook('preAction', async (thisCommand) => {
    const root = thisCommand.parent ?? thisCommand
    const opts = root.opts<{ dev?: boolean; hub?: string }>()
    if (opts.dev) process.env.SLAYZONE_DEV = '1'
    if (opts.hub !== undefined) await applyHubOverride(opts.hub)
  })

/**
 * Point this invocation at the hub named (or listening on the port) given to
 * `--hub`. Exits when it cannot be found: the operator asked for a SPECIFIC hub,
 * so quietly falling back to the ambient target would send the command somewhere
 * they did not choose.
 */
async function applyHubOverride(nameOrPort: string): Promise<void> {
  // No `extraPorts`: the desktop app's sidecar binds a fixed port inside the hub
  // block now, so `--hub app` resolves through the ordinary sweep. This used to
  // read the sidecar's OS-assigned port out of `settings.server_port`, guarded by
  // a database-file probe because `openDb()` exits the process when none exists.
  const hub = await findHub(nameOrPort)
  if (!hub) {
    const running = await discoverHubs()
    console.error(`No hub named or listening on "${nameOrPort}".`)
    console.error(
      running.length > 0
        ? `Running hubs: ${running.map((h) => `${h.name} (${h.port})`).join(', ')}`
        : 'No hubs are running on this machine.'
    )
    process.exit(1)
  }
  // Discovery only reaches loopback hubs, so the scheme is always plain http.
  //
  // The token comes from the env channel, which is address-agnostic and only ever
  // set deliberately. Dropping it here (as this did) meant `--hub` silently
  // downgraded to an unauthenticated request — invisible on a loopback hub, which
  // allows every co-located caller before it even looks at the header, and a flat
  // 401 the moment a hub enforces auth. `cli-hub-target.json`'s token is NOT used: it belongs
  // to whichever hub `hub use`/`hub login` targeted, which need not be this one.
  //
  // Falls back to the bootstrap owner file when SLAYZONE_HUB_TOKEN is unset — the
  // same fallback `api.ts`/`hub-request.ts` apply for their own no-token paths, and
  // keyed the same way: on whether the hub REQUIRES login (`/health`'s
  // `authRequired`), not on what started it. `--hub` names a hub BY DISCOVERY (this
  // machine only), so `hub.root` is always that hub's real dataRoot; on a hub with
  // login off the file never exists and this is skipped, same as the other two call
  // sites.
  const envToken = process.env.SLAYZONE_HUB_TOKEN
  let token = envToken || null
  if (!token && hub.authRequired) {
    token = (await readBootstrapOwner(hub.root))?.token ?? null
  }
  setHubOverride({ baseUrl: `http://127.0.0.1:${hub.port}`, token })
}

program.addCommand(tasksCommand())
program.addCommand(projectsCommand())
program.addCommand(tagsCommand())
program.addCommand(templatesCommand())
program.addCommand(automationsCommand())
program.addCommand(panelsCommand())
program.addCommand(processesCommand())
program.addCommand(completionsCommand(() => program))
program.addCommand(initCommand())
program.addCommand(ptyCommand())
program.addCommand(chatCommand())
program.addCommand(agentCommand())
program.addCommand(reportCommand())
program.addCommand(viewsCommand())
program.addCommand(hubCommand())
program.addCommand(computerCommand())
program.addCommand(updateCommand())

program.enablePositionalOptions(hasTransferDestination(process.argv.slice(2)))
program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

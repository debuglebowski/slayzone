import { Command } from 'commander'
import { apiGet } from '../api'
import { artifactsSubcommand } from './tasks/artifacts'

/**
 * `slay views`: your views (docs/plans/spaces-and-views.md) and their artifacts. A view
 * owns artifacts like a task does — an orchestrator can keep a daily brief or a status
 * page in one:
 *
 *   slay views list                                    → GET  /api/views
 *   slay views artifacts list <view>                   → GET  /api/views/:view/artifacts
 *   slay views artifacts create <title> --view <view>  → POST /api/views/:view/artifacts
 *   slay views artifacts write <artifactId>            → PUT  /api/artifacts/:id/content
 *   … every other `slay tasks artifacts` subcommand, on the view's artifacts.
 *
 * A view is named by its id or its name (any case), or a unique prefix of either; it is
 * always one of YOUR views (the hub's user the CLI acts for).
 */

interface ViewRow {
  id: string
  name: string
  icon: string
  projectIds: string[]
  /** Its one project, or null (all, or several). */
  scope: string | null
  artifactCount: number
}

export function viewsCommand(): Command {
  const cmd = new Command('views')
    .description('List your views and manage their artifacts')
    .showSuggestionAfterError(true)
    .showHelpAfterError(true)

  cmd
    .command('list')
    .description('List your views')
    .option('--json', 'Output as JSON')
    .action(async (opts: { json?: boolean }) => {
      const { data } = await apiGet<{ ok: true; data: ViewRow[] }>('/api/views')
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2))
        return
      }
      if (data.length === 0) {
        console.log('No views.')
        return
      }
      const nameW = Math.min(28, Math.max(4, ...data.map((v) => v.name.length)))
      console.log(`${'ID'.padEnd(20)}  ${'NAME'.padEnd(nameW)}  ARTIFACTS`)
      console.log(`${'-'.repeat(20)}  ${'-'.repeat(nameW)}  ${'-'.repeat(9)}`)
      for (const v of data)
        console.log(
          `${v.id.slice(0, 20).padEnd(20)}  ${v.name.slice(0, nameW).padEnd(nameW)}  ${v.artifactCount}`
        )
    })

  cmd.addCommand(artifactsSubcommand('view'))
  return cmd
}

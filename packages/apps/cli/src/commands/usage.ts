import { Command } from 'commander'
import type { ProviderUsage } from '@slayzone/terminal-contracts'
import { apiGet, apiGetFromDesktop } from '../api'

function filterProviders(rows: ProviderUsage[], filter: string): ProviderUsage[] {
  const name = filter.trim().toLowerCase()
  const aliases: Record<string, string> = {
    'claude-code': 'claude',
    'claude-chat': 'claude',
    'codex-chat': 'codex',
    'antigravity-chat': 'antigravity',
    agy: 'antigravity'
  }
  const id = aliases[name] ?? name
  const byId = rows.filter((row) => row.provider.toLowerCase() === id)
  return byId.length > 0 ? byId : rows.filter((row) => row.label.toLowerCase() === name)
}

function formatReset(iso: string, now: number): string {
  const remaining = Date.parse(iso) - now
  if (!Number.isFinite(remaining)) return '-'
  if (remaining <= 0) return 'now'
  const minutes = Math.floor(remaining / 60_000)
  if (minutes === 0) return '<1m'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

function printUsage(providers: ProviderUsage[]): void {
  if (providers.length === 0) {
    console.log('No providers with usage tracking enabled.')
    return
  }

  const now = Date.now()
  const rows = providers.flatMap(({ label, windows }) =>
    windows.length === 0
      ? [[label, '-', '-', '-']]
      : windows.map((window) => [
          label,
          window.label,
          Number.isFinite(window.utilization) ? `${Math.round(window.utilization)}%` : '-',
          formatReset(window.resetsAt, now)
        ])
  )
  const headings = ['PROVIDER', 'WINDOW', 'USED', 'RESETS IN']
  const widths = headings.map((heading, i) =>
    rows.reduce((width, row) => Math.max(width, row[i].length), heading.length)
  )
  for (const row of [headings, ...rows]) {
    console.log(row.map((cell, i) => (i === 3 ? cell : cell.padEnd(widths[i]))).join('  '))
  }

  for (const provider of providers) {
    if (provider.error) console.error(`${provider.label}: ${provider.error}`)
  }
}

export function usageCommand(): Command {
  return new Command('usage')
    .description('Show rate limits for providers configured in SlayZone desktop')
    .option('--provider <id|name>', 'Show only the named provider')
    .option('--json', 'Output as JSON')
    .action(async (options: { provider?: string; json?: boolean }, command: Command) => {
      const get = command.optsWithGlobals().hub === undefined ? apiGetFromDesktop : apiGet
      const { data } = await get<{ ok: true; data: ProviderUsage[] }>('/api/usage')
      const providers =
        options.provider === undefined ? data : filterProviders(data, options.provider)
      if (options.provider !== undefined && providers.length === 0) {
        throw new Error(`No usage provider matched ${JSON.stringify(options.provider)}.`)
      }
      if (options.json) console.log(JSON.stringify(providers, null, 2))
      else printUsage(providers)
    })
}

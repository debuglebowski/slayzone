import type { RepoEntry } from './types'

/**
 * A project's child repos (multi-repo mode) from its repo list (`listProjectRepos`):
 * none when the project folder is a repo itself, else its child repos by name. One
 * rule for the hub's `detectChildRepos` and for a client that already has the list.
 */
export function childReposOf(repos: readonly RepoEntry[]): { name: string; path: string }[] {
  if (repos.some((r) => r.kind === 'project-root')) return []
  return repos
    .filter((r) => r.kind === 'child-repo')
    .map((r) => ({ name: lastSegment(r.path), path: r.path }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The path's last segment, on either separator (the computer may be Windows). */
function lastSegment(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1)
}

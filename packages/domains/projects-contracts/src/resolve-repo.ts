import type { DetectedRepo } from './types'

export interface ResolvedRepo {
  path: string | null
  stale: boolean
}

/**
 * Which folder a task (or a project's home tab) works in.
 *
 * A project folder that holds several git repos lets the user pick one of them by
 * name (`repoName`). Without such a pick the work happens in the project folder
 * itself: a child repo is only ever used because the user chose it. A pick that no
 * longer matches anything detected (the repo was renamed or removed) falls back to
 * the first detected repo and says so with `stale`, so the UI can ask for a new pick.
 *
 * `projectPath` null (no folder on this computer) yields a null path wherever the
 * project folder would be the answer.
 */
export function resolveRepoPath(
  projectPath: string | null,
  detectedRepos: DetectedRepo[],
  repoName: string | null
): ResolvedRepo {
  const projectFolder: ResolvedRepo = { path: projectPath, stale: false }
  if (detectedRepos.length === 0 || repoName === null) return projectFolder
  const chosen = detectedRepos.find((repo) => repo.name === repoName)
  if (chosen) return { path: chosen.path, stale: false }
  return { path: detectedRepos[0].path, stale: true }
}

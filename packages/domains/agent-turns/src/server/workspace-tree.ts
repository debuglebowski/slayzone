/**
 * Spawn-free on purpose: the hub reaches this through git-snapshot (whose git runner
 * refuses on a switched-off hub), so it must not pull in workspace-capture's own
 * child_process runner (check-hub-exec-imports).
 */
import { copyFile, mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Runs one git command in the workspace with an env overlay. */
export type WorkspaceTreeGit = (
  args: string[],
  env?: Record<string, string>
) => Promise<{ text: string }>

/**
 * The working tree as a tree: HEAD plus every change on disk (tracked edits and
 * deletions, untracked files; ignored files left out), whatever the user staged.
 * Shared by legacy turn snapshots and chat observations; the user's index is never
 * written. A chat message waits for it before it reaches the agent, so it is built
 * from a copy of the user's index (`seedFromUserIndex`): `add -A` then re-reads only
 * the files that changed, not every file. Same tree as a fresh index.
 */
export async function writeWorkspaceTree(
  git: WorkspaceTreeGit,
  head: string | null
): Promise<string> {
  const temp = await mkdtemp(join(tmpdir(), 'slayzone-workspace-'))
  try {
    const index = join(temp, 'index')
    const env = { GIT_INDEX_FILE: index }
    if (!head || !(await seedFromUserIndex(git, index, head))) {
      await rm(index, { force: true })
      await git(['read-tree', ...(head ? [head] : ['--empty'])], env)
    }
    await git(['add', '-A'], env)
    const tree = (await git(['write-tree'], env)).text.trim()
    if (!tree) throw new Error('Could not write workspace tree')
    return tree
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

/**
 * Seed `index` with HEAD, carrying over the user index's stat cache: a copy of it,
 * merged with HEAD by a single-tree `read-tree -m` (HEAD's entries, the cached stat
 * info kept where the user's entry matches HEAD). The copy keeps the user index's
 * mtime, rounded down to the second, so git's racy-clean check still re-reads a file
 * edited in the second that index was written. False — the caller starts from a
 * fresh index — when the merge refuses (a conflict, an intent-to-add entry), on any
 * error, and when entries keep git from reading their files (skip-worktree,
 * assume-unchanged): a fresh index has none, and reads them.
 */
async function seedFromUserIndex(
  git: WorkspaceTreeGit,
  index: string,
  head: string
): Promise<boolean> {
  try {
    const user = (
      await git(['rev-parse', '--path-format=absolute', '--git-path', 'index'])
    ).text.trim()
    if (!user) return false
    const { mtimeMs } = await stat(user)
    await copyFile(user, index)
    const second = Math.floor(mtimeMs / 1000)
    await utimes(index, second, second)
    const env = { GIT_INDEX_FILE: index }
    await git(['read-tree', '-m', head], env)
    // `ls-files -v` tags: H cached, S skip-worktree, lowercase assume-unchanged.
    const tags = (await git(['ls-files', '-v'], env)).text
    return !/^(?:S|[a-z]) /m.test(tags)
  } catch {
    return false
  }
}

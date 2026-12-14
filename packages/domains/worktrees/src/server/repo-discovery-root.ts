/**
 * Where repo discovery (`listProjectRepos` / `detectChildRepos`) runs, and on which
 * folder — ONE resolution for both.
 *
 * A project has one folder per computer. The client used to send the folder (the
 * project's, on the TASK's computer) while the hub routed the walk by the project
 * (the PROJECT's computer): for a task on another computer than its project's
 * default, a Mac path was walked on a Linux computer, refused there (-32006), on
 * every refetch. Now the hub picks the computer from the scope (the task's, else the
 * project's — as a pty spawn does) and reads the project's folder ON THAT computer,
 * so the two can never disagree. A folder the client sends is ignored.
 *
 * @module worktrees/server/repo-discovery-root
 */
import type { SlayzoneDb } from '@slayzone/platform'

export interface DiscoveryRootDeps {
  /** The computer a scope's work runs on (workspace seam: explicit → task → project → default). */
  resolveComputer(target: {
    computerId?: string | null
    taskId?: string
    projectId?: string
  }): Promise<string | null>
  /**
   * The project's folder on `computerId` (a usable placement), null when there is none.
   * `computerId` null (a host with no computers): the hub's own folder for it.
   */
  projectRootOn(
    db: SlayzoneDb,
    projectId: string,
    computerId: string | null
  ): Promise<string | null>
}

export interface DiscoveryTarget {
  computerId?: string | null
  taskId?: string
  projectId?: string
  /** Sent by clients (and needed by hubs before 0.48); never read here. */
  projectPath?: string
}

/** The computer discovery runs on and the folder it walks there (null: none). */
export async function resolveDiscoveryRoot(
  db: SlayzoneDb,
  target: DiscoveryTarget,
  deps: DiscoveryRootDeps
): Promise<{ computerId: string | null; root: string | null }> {
  const scope = {
    computerId: target.computerId,
    taskId: target.taskId,
    projectId: target.projectId
  }
  const computerId = await deps.resolveComputer(scope)
  const projectId = target.taskId
    ? (
        await db.get<{ project_id: string | null }>('SELECT project_id FROM tasks WHERE id = ?', [
          target.taskId
        ])
      )?.project_id
    : target.projectId
  const root = projectId ? await deps.projectRootOn(db, projectId, computerId) : null
  return { computerId, root }
}

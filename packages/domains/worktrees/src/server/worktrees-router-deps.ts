// What the `worktrees` router needs from its host, injected so this domain never
// imports `@slayzone/api`. Both registries it reads are api's and shared with routers
// still in api (the workspace fs seam with `workspace`/`fileEditor`, `AppDeps` with
// most of them), so api wires this seam at load and each member reads its registry
// live on every call (`api/src/domain-router-deps.ts`).
import type { WorkspaceFsAdapters } from '@slayzone/file-editor/server'
import type { DiscoveryRootDeps } from './repo-discovery-root'

/** Which machine a workspace path belongs to, as a pty spawn resolves it. */
export type WorktreesComputerTarget = {
  computerId?: string | null
  taskId?: string
  projectId?: string
  /**
   * The op is about the task's whole project (its Worktrees tab, B1): routed to the
   * task's computer, run in the project's path scope (platform/path-scope).
   */
  projectWide?: boolean
}

export type WorktreesRouterDeps = {
  /** The workspace filesystem seam: fs adapters + the computer owning a target. */
  getWorkspace: () => {
    fs: WorkspaceFsAdapters
    resolveComputer: (target: WorktreesComputerTarget) => Promise<string | null>
  }
  /**
   * The project's folder on a computer (its usable placement); computer null — a host
   * with no computers — the hub's own folder for it. Repo discovery reads it for the
   * computer it routes to, so path and computer come from one resolution.
   */
  projectRootOn: DiscoveryRootDeps['projectRootOn']
  /** Electron shell op (host-only), over the capability bridge. */
  shellOpenPath: (absPath: string) => Promise<string>
}

let deps: WorktreesRouterDeps | null = null

export function setWorktreesRouterDeps(next: WorktreesRouterDeps): void {
  deps = next
}

/** The deps, or null when nothing composed the router (a bare `createCaller`). */
export function getWorktreesRouterDepsOrNull(): WorktreesRouterDeps | null {
  return deps
}

export function getWorktreesRouterDeps(): WorktreesRouterDeps {
  if (!deps)
    throw new Error(
      'worktrees router deps not initialized — @slayzone/api wires them when it composes the router'
    )
  return deps
}

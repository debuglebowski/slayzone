// What the `sharing` router needs from its host, injected so this domain never imports
// `@slayzone/api`: the access decision (`access.ts`) is api's, and copying a
// computer-held artifact to the hub is the hub's (`computer-artifacts.ts`). api wires
// the first at load (`api/src/domain-router-deps.ts`), the hub the rest.
import type { TrpcContext } from '@slayzone/trpc-server'
import type { AccessRole } from './project-access'

export type SharingRouterDeps = {
  /** The caller's role on a resource (null: none, or it does not exist). */
  roleOf: (
    ctx: TrpcContext,
    resource: { kind: 'project' | 'task' | 'artifact' | 'taskOwner'; id: string }
  ) => Promise<AccessRole | null>
  /** Who-may-see-what changed: every live access decision is made again. */
  invalidate: () => void
  /** These tasks changed (visibility, or an assignee cleared): subscribed boards refetch them. */
  tasksChanged: (taskIds: readonly string[]) => void
  /**
   * A task became reachable by someone besides its owner: its artifacts held by a
   * computer move to the hub (a shared artifact always lives there). In the
   * background: a copy can take a while, and a computer that is away is retried.
   */
  onTaskShared: (taskId: string) => void
  /** The same, for every project-visible task of a project that gained a member. */
  onProjectShared: (projectId: string) => void
  /**
   * Move one computer-held artifact (every version) to the hub, answering its id
   * there (a new one: see hub `artifact-promotion.ts`); a hub one answers itself.
   */
  promoteArtifact: (artifactId: string) => Promise<string>
  /**
   * These users' access changed: their own agents on a task they may no longer edit
   * stop (they ran it on their computer as someone allowed to; no longer). In the
   * background.
   */
  accessChanged: (userIds: readonly string[]) => void
}

// Unwired (a unit harness, a hub without login): nobody but the owner, nothing to move.
let deps: SharingRouterDeps = {
  roleOf: async () => null,
  invalidate: () => undefined,
  tasksChanged: () => undefined,
  onTaskShared: () => undefined,
  onProjectShared: () => undefined,
  promoteArtifact: async (id) => id,
  accessChanged: () => undefined
}

export function setSharingRouterDeps(next: Partial<SharingRouterDeps>): void {
  deps = { ...deps, ...next }
}

export function getSharingRouterDeps(): SharingRouterDeps {
  return deps
}

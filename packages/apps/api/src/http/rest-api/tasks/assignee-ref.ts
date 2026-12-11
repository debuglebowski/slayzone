import { currentSecurityContext } from '@slayzone/platform/security-log'
import { getHubAdminDeps } from '@slayzone/content-erasure/router'
import type { ResolveFailure } from '../resolve'

/**
 * `assigneeUser` in a task create / subtask / update body (the CLI's `--assignee`): a
 * hub user given as `me`, an email (case-insensitive) or a user id. `null` unassigns.
 * The body's `assigneeUserId` is then the id. Whether that person may be assigned
 * (one of the project's people) is the task ops' check, not this one.
 *
 * Mutates `body`. Answers a failure to send back as is, or null.
 */
export async function applyAssigneeRef(
  body: Record<string, unknown>
): Promise<ResolveFailure | null> {
  if (!('assigneeUser' in body)) return null
  const ref = body.assigneeUser
  delete body.assigneeUser
  if (ref === null) {
    body.assigneeUserId = null
    return null
  }
  if (typeof ref !== 'string' || ref.trim() === '') {
    return { status: 400, error: 'assigneeUser must be "me", an email or a user id (or null).' }
  }
  const wanted = ref.trim()
  if (wanted.toLowerCase() === 'me') {
    const actor = currentSecurityContext()?.actor ?? null
    if (!actor)
      return { status: 400, error: 'No signed-in user to assign: "me" needs a hub with login.' }
    body.assigneeUserId = actor
    return null
  }
  if (wanted.includes('@')) {
    const admin = getHubAdminDeps()
    const users = admin?.users.ready() ? await admin.users.list() : []
    const email = wanted.toLowerCase()
    const user = users.find((u) => u.disabledAt === null && u.email.toLowerCase() === email)
    // The same answer as for an account outside the project (task ops): whether an
    // email has an account on this hub is not this caller's to learn.
    if (!user) {
      return {
        status: 400,
        error: "That person is not in this task's project. Add them to the project first."
      }
    }
    body.assigneeUserId = user.id
    return null
  }
  body.assigneeUserId = wanted
  return null
}

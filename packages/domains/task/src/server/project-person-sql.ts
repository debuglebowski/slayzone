/**
 * SQL: user `user` is one of project `project`'s people, meaning its owner or a
 * member. `project` and `user` are SQL expressions (`?`, a column). A task can only
 * be assigned to these people, and only shared with them (see the sharing router).
 * An update is checked against them (`assertValidTaskUpdate`). A move to another
 * project keeps an assignee only if they are one of the target's people
 * (`task:move-project`). Removing a member clears their assignments in that project.
 */
export const IS_PROJECT_PERSON_SQL = (project: string, user: string): string =>
  `(EXISTS (SELECT 1 FROM projects pp WHERE pp.id = ${project} AND pp.owner_user_id = ${user})
    OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = ${project} AND pm.user_id = ${user}))`

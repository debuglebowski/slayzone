export {
  listAllProjects,
  getProject,
  createProject,
  assignUnownedProjects,
  updateProject,
  deleteProject,
  uploadProjectIcon,
  relocateProjectIcons,
  reorderProjects,
  parseProject,
  projectFolder,
  projectFolders,
  projectFolderOf,
  projectIconsDirOf,
  unlinkProjectIconFiles
} from './project-store'
export { projectMovingSql, projectNotInTransitSql } from './project-move-sql'
export {
  listProjectGroups,
  createProjectGroup,
  createFolderWithProjects,
  updateProjectGroup,
  deleteProjectGroup,
  moveProjectToGroup,
  reorderTopLevel,
  reorderProjectsInGroup,
  type ProjectGroupsSnapshot
} from './project-groups-store'
export {
  setProjectFolderHost,
  getProjectFolderHost,
  NoComputerForFolderError,
  type ProjectFolderHost
} from './project-folders'
export {
  attachPlacements,
  attachPlacement,
  setProjectComputerResolver,
  type ProjectComputerResolver
} from './project-placements'
export {
  projectGroupsRouter,
  type ProjectGroupsRouter,
  type ProjectGroupsMounts
} from './project-groups-router'
// `projects.*` tRPC router + the host seam it reads. Composed by `@slayzone/api`,
// which also wires the seam from its computer gateway registry.
export { projectsRouter, type ProjectsRouter } from './projects-router'
export {
  setProjectsRouterDeps,
  getProjectsRouterDeps,
  type ProjectsRouterDeps
} from './projects-router-deps'
export type { ProjectsMounts } from './router-mounts'
export {
  emitSharingChanged,
  accessChangedFor,
  sharingRouter,
  type SharingRouter,
  type SharingChangedEvent
} from './sharing-router'
export {
  setSharingRouterDeps,
  getSharingRouterDeps,
  type SharingRouterDeps
} from './sharing-router-deps'
export { createTaskAutomation, type TaskAutomation } from './task-automation'
export {
  ACCESS_ROLES,
  accessRoleOf,
  mayAccessProject,
  mayAccessProjectId,
  maxRole,
  roleAtLeast,
  type AccessGrant,
  type AccessRole,
  type ProjectAccessPrincipal,
  type ProjectAccessRequest,
  type ProjectOwnership,
  type SharedOwnership
} from './project-access'

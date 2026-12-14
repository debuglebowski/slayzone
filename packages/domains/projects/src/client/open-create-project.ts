import { useDialogStore } from '@slayzone/dialogs'
import type { ProjectStartMode } from '@slayzone/projects-contracts'

/**
 * Open the app's Create Project dialog on a hub (null = the default hub). The app
 * shell owns the dialog and what follows a create (the board shows and selects the
 * project); this is the way in for a surface that does not, like a hub's Settings
 * page, or the empty Home. `startMode` preselects how the project starts.
 */
export function openCreateProject(
  hubId: string | null = null,
  options?: { startMode?: ProjectStartMode }
): void {
  useDialogStore.getState().openCreateProject(hubId, options)
}

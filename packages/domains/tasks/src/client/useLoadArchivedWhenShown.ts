import { useEffect } from 'react'

/**
 * While a project's board shows archived tasks ("Show archived"), hold them beside a
 * board that leaves them out (`useTasksData().loadArchived`). Asked again when the
 * project or the setting changes.
 */
export function useLoadArchivedWhenShown(
  loadArchived: (projectId: string) => Promise<void>,
  projectId: string | null | undefined,
  showArchived: boolean
): void {
  useEffect(() => {
    if (projectId && showArchived) void loadArchived(projectId)
  }, [loadArchived, projectId, showArchived])
}

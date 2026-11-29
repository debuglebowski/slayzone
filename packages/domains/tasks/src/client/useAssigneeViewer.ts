import { useMemo } from 'react'
import { useSharingStatus } from '@slayzone/projects/client'

/**
 * Who is viewing the board, for the assignee filter (`applyFilters`'s `viewer`).
 * Null on a hub without login: it has no people, so the filter is ignored. Stable
 * across renders while the viewer stays the same.
 */
export function useAssigneeViewer(): { userId: string } | null {
  const { enabled, userId } = useSharingStatus()
  const viewerId = enabled ? userId : null
  return useMemo(() => (viewerId ? { userId: viewerId } : null), [viewerId])
}

import { useEffect, useCallback, useMemo } from 'react'
import { create } from 'zustand'
import { getTrpcClient } from './trpc'
import { type FilterState, defaultFilterState, migrateFilterState } from './FilterState'

function getFilterKey(projectId: string): string {
  return projectId ? `filter:${projectId}` : 'filter:none'
}

interface FilterStore {
  filters: Record<string, FilterState>
  loaded: Record<string, true>
  loading: Record<string, true>
  ensureLoaded: (projectId: string) => void
  setFilter: (projectId: string, filter: FilterState) => void
  flushPending: () => void
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingSaves = new Map<string, FilterState>()

function flushOne(projectId: string): void {
  const t = saveTimers.get(projectId)
  if (t) clearTimeout(t)
  saveTimers.delete(projectId)
  const pending = pendingSaves.get(projectId)
  if (pending) {
    pendingSaves.delete(projectId)
    void getTrpcClient().settings.set.mutate({
      key: getFilterKey(projectId),
      value: JSON.stringify(pending)
    })
  }
}

export const useFilterStore = create<FilterStore>((set, get) => ({
  filters: {},
  loaded: {},
  loading: {},
  ensureLoaded: (projectId) => {
    const s = get()
    if (s.loaded[projectId] || s.loading[projectId]) return
    set({ loading: { ...s.loading, [projectId]: true } })
    getTrpcClient()
      .settings.get.query({ key: getFilterKey(projectId) })
      .then((value) => {
        let next: FilterState = defaultFilterState
        if (value) {
          try {
            next = migrateFilterState(JSON.parse(value))
          } catch {
            /* keep default */
          }
        }
        set((s2) => {
          const { [projectId]: _omit, ...restLoading } = s2.loading
          return {
            filters: { ...s2.filters, [projectId]: next },
            loaded: { ...s2.loaded, [projectId]: true },
            loading: restLoading
          }
        })
      })
  },
  setFilter: (projectId, filter) => {
    set((s) => ({
      filters: { ...s.filters, [projectId]: filter },
      loaded: { ...s.loaded, [projectId]: true }
    }))
    pendingSaves.set(projectId, filter)
    const existing = saveTimers.get(projectId)
    if (existing) clearTimeout(existing)
    saveTimers.set(
      projectId,
      setTimeout(() => flushOne(projectId), 500)
    )
  },
  flushPending: () => {
    for (const id of Array.from(saveTimers.keys())) flushOne(id)
  }
}))

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => useFilterStore.getState().flushPending())
}

export function useFilterState(projectId: string): [FilterState, (filter: FilterState) => void] {
  const ensureLoaded = useFilterStore((s) => s.ensureLoaded)
  const setStoreFilter = useFilterStore((s) => s.setFilter)
  const filter = useFilterStore((s) => s.filters[projectId] ?? defaultFilterState)

  useEffect(() => {
    ensureLoaded(projectId)
  }, [projectId, ensureLoaded])

  const setFilter = useCallback(
    (next: FilterState) => setStoreFilter(projectId, next),
    [projectId, setStoreFilter]
  )

  return [filter, setFilter]
}

/**
 * Read-only filter state for a set of projects. Triggers loads for any
 * not-yet-loaded ids and re-renders when any tracked project's filter changes.
 */
export function useFilterStateMap(projectIds: string[]): Record<string, FilterState> {
  const ensureLoaded = useFilterStore((s) => s.ensureLoaded)
  const filters = useFilterStore((s) => s.filters)

  const key = useMemo(() => projectIds.slice().sort().join('|'), [projectIds])
  useEffect(() => {
    for (const id of projectIds) ensureLoaded(id)
  }, [key, ensureLoaded]) // eslint-disable-line react-hooks/exhaustive-deps

  return filters
}

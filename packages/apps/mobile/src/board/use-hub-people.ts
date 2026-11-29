import { useQuery } from '@tanstack/react-query'
import { useTRPC } from '../trpc'
import type { BoardViewer } from './board-model'
import type { CardPeople } from './card-model'

/** One of a project's people, as the assignee filter lists them. */
export interface BoardPerson {
  id: string
  name: string
}

export interface HubPeople {
  /** The signed-in user; null on a hub without login (no assignee filter, no badges). */
  viewer: BoardViewer
  /** The project's owner and members (the people a task can be assigned to). */
  people: BoardPerson[]
  /** Names an assignee on a card; null without login. */
  cardPeople: CardPeople | null
}

const NONE: HubPeople = { viewer: null, people: [], cardPeople: null }

/**
 * Who is looking at the board and who the project's people are, for the assignee
 * filter and the card badge (desktop's `useSharingStatus`, `useDirectory`,
 * `useProjectPeople`). Reads the hub of the enclosing `HubScope` (its query cache).
 * Only a hub with login has people; a hub without login, or one that cannot answer,
 * gives `NONE`: no assignee filter and no badges.
 */
export function useHubPeople(projectId: string | null): HubPeople {
  const trpc = useTRPC()
  const status = useQuery({
    ...trpc.sharing.status.queryOptions(),
    staleTime: Infinity,
    retry: false
  })
  const enabled = status.data?.enabled === true && !!status.data.userId
  const directory = useQuery({
    ...trpc.sharing.directory.queryOptions(),
    enabled,
    staleTime: 60_000,
    retry: false
  })
  const members = useQuery({
    ...trpc.sharing.projectMembers.queryOptions({ projectId: projectId ?? '' }),
    enabled: enabled && !!projectId,
    retry: false
  })
  const userId = status.data?.userId
  if (!enabled || !userId) return NONE
  const users = new Map((directory.data ?? []).map((u) => [u.id, u]))
  const nameOf = (id: string): string => {
    const u = users.get(id)
    return u ? u.name || u.email : 'Former user'
  }
  const ids = [
    ...(members.data?.ownerUserId ? [members.data.ownerUserId] : []),
    ...(members.data?.members ?? []).map((m) => m.userId)
  ]
  return {
    viewer: { userId },
    people: ids.filter((id) => users.has(id)).map((id) => ({ id, name: nameOf(id) })),
    cardPeople: directory.data ? { viewerId: userId, nameOf } : null
  }
}

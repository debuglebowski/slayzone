import {
  Activity,
  Bug,
  Clock,
  Inbox,
  LayoutGrid,
  List,
  MessageSquare,
  Star,
  type LucideIcon
} from 'lucide-react'
import type { ViewIcon, ViewShow } from '@slayzone/tabs-state'

/** A view's icon (its `icon` key), in the sidebar, the view page and Configure view. */
export const VIEW_ICON: Record<ViewIcon, LucideIcon> = {
  inbox: Inbox,
  grid: LayoutGrid,
  activity: Activity,
  clock: Clock,
  chat: MessageSquare,
  bug: Bug,
  star: Star,
  list: List
}

/** What each Show is called. */
export const VIEW_SHOW_LABEL: Record<ViewShow, string> = {
  all: 'Everything',
  needs: 'Needs me',
  running: 'Running',
  review: 'In review',
  bugs: 'Bugs'
}

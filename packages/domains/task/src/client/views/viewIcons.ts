import {
  Activity,
  Bug,
  Clock,
  Eye,
  GitPullRequest,
  Inbox,
  LayoutGrid,
  List,
  MessageSquare,
  Play,
  Star,
  type LucideIcon
} from 'lucide-react'
import type { ViewIcon, ViewTaskFilter } from '@slayzone/tabs-state'

/** A view's icon (its `icon` key), in the sidebar, the view page and Configure view. */
export const VIEW_ICON: Record<ViewIcon, LucideIcon> = {
  inbox: Inbox,
  grid: LayoutGrid,
  activity: Activity,
  clock: Clock,
  chat: MessageSquare,
  bug: Bug,
  star: Star,
  list: List,
  pr: GitPullRequest
}

/** What each task filter is called. */
export const VIEW_TASK_FILTER_LABEL: Record<ViewTaskFilter, string> = {
  needs: 'Needs me',
  running: 'Running',
  review: 'In review',
  bugs: 'Bugs'
}

/** Each task filter's icon, in Configure view's picker. */
export const VIEW_TASK_FILTER_ICON: Record<ViewTaskFilter, LucideIcon> = {
  needs: MessageSquare,
  running: Play,
  review: Eye,
  bugs: Bug
}

/** What each task filter lets through (`passesTaskFilter`), in a line. */
export const VIEW_TASK_FILTER_HINT: Record<ViewTaskFilter, string> = {
  needs: 'Its agent needs you: a finished turn, a question or a permission',
  running: 'An agent is working on it',
  review: 'In review (status or column)',
  bugs: 'Tagged as a bug'
}

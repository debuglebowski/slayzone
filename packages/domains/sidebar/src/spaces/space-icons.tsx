import {
  Bot,
  CircleDashed,
  GitPullRequest,
  Clock,
  Heading,
  Inbox,
  Layers,
  LayoutGrid,
  List,
  ListChecks,
  ListTodo,
  ListTree,
  Minus,
  Rows3,
  Sparkles,
  Star,
  Sun,
  Target,
  type LucideIcon
} from 'lucide-react'
import type { SpaceBlockType, SpaceIcon } from '@slayzone/tabs-state'
import { useShortcutDisplay } from '@slayzone/ui'

export const SPACE_ICON: Record<SpaceIcon, LucideIcon> = {
  sun: Sun,
  tree: ListTree,
  sparkles: Sparkles,
  status: CircleDashed,
  clock: Clock,
  rows: Rows3,
  grid: LayoutGrid,
  bot: Bot,
  target: Target,
  list: List,
  inbox: Inbox,
  star: Star,
  layers: Layers
}

export const BLOCK_ICON: Record<SpaceBlockType, LucideIcon> = {
  tasks: ListTodo,
  projects: ListTree,
  views: LayoutGrid,
  reviews: GitPullRequest,
  triage: ListChecks,
  heading: Heading,
  divider: Minus
}

export function SpaceIconView({
  icon,
  className
}: {
  icon: SpaceIcon
  className?: string
}): React.JSX.Element {
  const Icon = SPACE_ICON[icon] ?? Layers
  return <Icon className={className} />
}

/**
 * The shortcut label of the `index`-th visible space ("⌃3"), or null past the ninth or
 * when unbound. One hook call per list: returns a formatter.
 */
export function useSpaceShortcutLabel(): (index: number) => string | null {
  const range = useShortcutDisplay('switch-space-1-9')
  return (index) => (range && index < 9 ? range.replace(/1-9$/, String(index + 1)) : null)
}

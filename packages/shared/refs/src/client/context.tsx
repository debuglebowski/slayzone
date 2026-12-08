import { createContext, use, type ReactNode } from 'react'
import type { RefTarget } from '../grammar'

/**
 * How a host shows references. Text surfaces (chat, Inbox, artifacts, PR bodies) know no
 * tasks or projects: they find references and ask the renderer here. The app provides one
 * renderer for every kind, built from each domain's chip; no renderer, or a reference to
 * nothing known: the text stays as written.
 */
export interface RefRendererProps {
  target: RefTarget
  /** An explicit link's own label (`[label](slayzone://task/…)`); null for a bare reference. */
  label: ReactNode | null
  /** What shows when the reference names nothing known: the text as written. */
  fallback: ReactNode
}

/** Renders one reference: returns the host's chip element (a stable component of its own). */
export type RefRenderer = (props: RefRendererProps) => ReactNode

export const RefRendererContext = createContext<RefRenderer | null>(null)

/** One reference, through the host's renderer (or as its fallback). */
export function Ref(props: RefRendererProps): React.JSX.Element {
  const render = use(RefRendererContext)
  return <>{render ? render(props) : props.fallback}</>
}

export interface RefOpenOptions {
  /** ⌘/Ctrl-click: open without leaving the current view where the kind allows it. */
  background?: boolean
  /** The task the target belongs to (an artifact's, a process's): it opens in that task. */
  taskId?: string
  /** The hub the reference was shown from (`RefScope.hubId`): it resolves there. */
  hubId?: string | null
}

/** Opens what a reference names (the app's navigation: a task's tab, a project's board…). */
export type RefOpener = (target: RefTarget, opts?: RefOpenOptions) => void

export const RefOpenerContext = createContext<RefOpener | null>(null)

export function useRefOpener(): RefOpener | null {
  return use(RefOpenerContext)
}

/**
 * Where references are shown from. A `pr:12` (no repo) names a pull request of this task's
 * repo, a `panel:git` this task's panel; an artifact resolves among this task's first.
 */
export interface RefScope {
  taskId?: string | null
  /** The hub the surface's data belongs to (an Inbox row's hub, a task page's hub). */
  hubId?: string | null
  /** The task's repo checkout (a bare `pr:12` or `commit:abc1234` is read there). */
  repoPath?: string | null
}

export const RefScopeContext = createContext<RefScope>({})

export function useRefScope(): RefScope {
  return use(RefScopeContext)
}

/** Something the composer's `@` can insert as a reference. */
export interface RefSuggestion {
  target: RefTarget
  label: string
  /** A second line: a task's project, a kind's name. */
  detail?: string
}

/** The references whose names match what is typed after `@` (best first, at most `limit`). */
export type RefSuggester = (query: string, limit: number) => RefSuggestion[]

export const RefSuggestContext = createContext<RefSuggester | null>(null)

export function useRefSuggester(): RefSuggester | null {
  return use(RefSuggestContext)
}

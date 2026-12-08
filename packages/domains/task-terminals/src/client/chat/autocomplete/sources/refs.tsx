import { FolderKanban, LayoutGrid, ListTodo, type LucideIcon } from 'lucide-react'
import { refText, type RefKind } from '@slayzone/refs'
import type { RefSuggester, RefSuggestion } from '@slayzone/refs/client'
import type { AutocompleteSource } from '../types'
import { spliceReplace } from '../useAutocomplete'
import { detectAtTrigger } from './files'

/** How many references `@` offers above the files. */
const SHOWN = 6
/** A reference inserts a short id (`task:1a2b3c4d`): chips resolve a unique prefix. */
const SHORT_ID = 8

const ICON: Partial<Record<RefKind, LucideIcon>> = {
  task: ListTodo,
  project: FolderKanban,
  view: LayoutGrid
}

/**
 * `@` offers tasks (and projects, views) above the files: picking one inserts its
 * reference (`task:1a2b3c4d`), which the chat shows as a chip and the agent can read
 * with `slay`. Suggestions come from the app (`RefSuggestContext`); read through a getter
 * so the source keeps its identity while the app's data changes. Nothing typed yet:
 * files only (the list would bury them).
 */
export function createRefsSource(
  getSuggester: () => RefSuggester | null
): AutocompleteSource<RefSuggestion> {
  return {
    id: 'refs',
    detect: detectAtTrigger,
    fetch: async () => [],
    filter: (_items, query) => (query ? (getSuggester()?.(query, SHOWN) ?? []) : []),
    getKey: (s) => `${s.target.kind}:${s.target.ref}`,
    render: (s) => {
      const Icon = ICON[s.target.kind] ?? ListTodo
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs">{s.label}</span>
          {s.detail && (
            <span className="ml-auto shrink-0 truncate text-2xs text-muted-foreground">
              {s.detail}
            </span>
          )}
        </div>
      )
    },
    accept(s, ctx) {
      const ref = /^[0-9a-f-]{36}$/i.test(s.target.ref)
        ? s.target.ref.slice(0, SHORT_ID)
        : s.target.ref
      const text = refText({ ...s.target, ref })
      ctx.setDraft(spliceReplace(ctx.draft, ctx.tokenStart, ctx.tokenEnd, `${text} `))
    }
  }
}

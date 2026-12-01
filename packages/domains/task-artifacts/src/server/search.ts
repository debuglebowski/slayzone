import { getEffectiveRenderMode, isBinaryRenderMode } from '@slayzone/task-contracts'
import type { RenderMode } from '@slayzone/task-contracts'
import { BlobStore } from './blob-store'
import type { DbLike } from './db'
import { getCurrentVersion } from './resolve'
import { readVersionContent } from './mutations'
import type {
  ArtifactSearchMatch,
  ArtifactSearchReport,
  ArtifactSearchResult,
  SkippedLargeArtifact
} from '../shared/types'

// The report's wire types live in `../shared` (the phone reads them too); re-exported here
// for the server-side callers that always imported them from this module.
export type {
  ArtifactSearchMatch,
  ArtifactSearchReport,
  ArtifactSearchResult,
  SkippedLargeArtifact
}

/**
 * Artifact title + content search.
 *
 * Lifted verbatim (semantics, wording, limits) out of `slay tasks artifacts
 * search`, which used to open the SQLite file and the blob store directly. It
 * has to live server-side: the scan reads every in-scope artifact's CURRENT
 * VERSION out of the content-addressed blob store, which only the host holding
 * that store can do — a CLI on another machine cannot.
 *
 * Synchronous (`DbLike` + `BlobStore`) because that is what the version helpers
 * take, so this runs inside the DB worker as a named txn — one round trip for
 * the whole scan instead of N per-artifact reads across the worker boundary.
 */

export interface SearchMatcher {
  test: (s: string) => boolean
}

export interface ArtifactSearchOptions {
  query: string
  /** null = every task (the CLI's `--all-tasks`). */
  taskId?: string | null
  folderId?: string | null
  /**
   * Only artifacts of tasks in these projects (a hub with login: the caller's own,
   * T-18). Null/absent = every project, as before.
   */
  projectIds?: readonly string[] | null
  /**
   * Only artifacts of these tasks (a hub with login: the tasks the caller may see —
   * a shared project still holds private tasks of others, T-100). Null/absent = no
   * task restriction beyond `projectIds`.
   */
  taskIds?: readonly string[] | null
  titlesOnly?: boolean
  contentOnly?: boolean
  regex?: boolean
  caseSensitive?: boolean
  limit?: number
  maxMatches?: number
  /** Internal routing exclusion: locator rows are not files on this backend. */
  excludeArtifactIds?: readonly string[]
  /**
   * Only artifacts of this kind of owner: `task` for a scan across tasks, which a
   * view's artifacts (one user's workspace, not a task) are not part of. Ignored by a
   * store without views (a computer's: every artifact there is a task's).
   */
  ownerKind?: 'task' | 'view'
}

/** A content scan above this many bytes is skipped rather than read. */
export const MAX_SCAN_BYTES = 5_000_000
/** Snippets longer than this are truncated with an ellipsis. */
export const SNIPPET_MAX = 200

/** Thrown for an uncompilable `--regex` pattern; the caller maps it to a 400. */
export class InvalidSearchRegexError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidSearchRegexError'
  }
}

export function compileMatcher(
  query: string,
  opts: { regex?: boolean; caseSensitive?: boolean }
): SearchMatcher {
  if (opts.regex) {
    let re: RegExp
    try {
      re = new RegExp(query, opts.caseSensitive ? '' : 'i')
    } catch (e) {
      throw new InvalidSearchRegexError((e as Error).message)
    }
    return { test: (s) => re.test(s) }
  }
  if (opts.caseSensitive) {
    return { test: (s) => s.includes(query) }
  }
  const q = query.toLowerCase()
  return { test: (s) => s.toLowerCase().includes(q) }
}

/** Tabs/control chars → spaces, then truncate. Keeps a snippet single-line. */
export function sanitizeSnippet(s: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is this function's entire purpose — it strips them so a snippet stays single-line
  const cleaned = s.replace(/[\t\x00-\x08\x0b-\x1f\x7f]/g, ' ')
  return cleaned.length > SNIPPET_MAX ? cleaned.slice(0, SNIPPET_MAX) + '…' : cleaned
}

export function scanContentForMatches(
  content: string,
  matcher: SearchMatcher,
  maxMatches: number
): ArtifactSearchMatch[] {
  const lines = content.split('\n')
  const out: ArtifactSearchMatch[] = []
  for (let i = 0; i < lines.length; i++) {
    if (matcher.test(lines[i])) {
      out.push({
        type: 'content',
        line: i + 1,
        snippet: sanitizeSnippet(lines[i]),
        contextBefore: i > 0 ? sanitizeSnippet(lines[i - 1]) : null,
        contextAfter: i + 1 < lines.length ? sanitizeSnippet(lines[i + 1]) : null
      })
      if (out.length >= maxMatches) break
    }
  }
  return out
}

interface ArtifactScanRow {
  id: string
  task_id: string
  title: string
  render_mode: string | null
  updated_at: string
}

/**
 * Scan artifact titles + current-version content.
 *
 * `taskId`/`folderId` are already-resolved FULL ids (the route expands prefixes
 * before calling), so this never re-implements id resolution.
 */
export function searchArtifacts(
  db: DbLike,
  blobStore: BlobStore,
  opts: ArtifactSearchOptions
): ArtifactSearchReport {
  const matcher = compileMatcher(opts.query, opts)
  const limit = opts.limit ?? 50
  const maxMatches = opts.maxMatches ?? 20

  const sqlParts = ['SELECT * FROM task_artifacts WHERE 1=1']
  const params: unknown[] = []
  if (opts.taskId) {
    sqlParts.push('AND task_id = ?')
    params.push(opts.taskId)
  }
  if (opts.folderId) {
    sqlParts.push('AND folder_id = ?')
    params.push(opts.folderId)
  }
  if (opts.projectIds) {
    sqlParts.push(
      opts.projectIds.length === 0
        ? 'AND 0'
        : `AND task_id IN (SELECT id FROM tasks WHERE project_id IN (${opts.projectIds.map(() => '?').join(', ')}))`
    )
    params.push(...opts.projectIds)
  }
  if (opts.taskIds) {
    sqlParts.push('AND task_id IN (SELECT value FROM json_each(?))')
    params.push(JSON.stringify(opts.taskIds))
  }
  if (
    opts.ownerKind &&
    (db.prepare('PRAGMA table_info(task_artifacts)').all() as Array<{ name: string }>).some(
      (c) => c.name === 'owner_kind'
    )
  ) {
    sqlParts.push('AND owner_kind = ?')
    params.push(opts.ownerKind)
  }
  if (opts.excludeArtifactIds?.length) {
    sqlParts.push('AND id NOT IN (SELECT value FROM json_each(?))')
    params.push(JSON.stringify(opts.excludeArtifactIds))
  }
  sqlParts.push('ORDER BY julianday(updated_at) DESC, id ASC')
  const artifacts = db.prepare(sqlParts.join(' ')).all(...params) as ArtifactScanRow[]

  const results: ArtifactSearchResult[] = []
  const skippedLarge: SkippedLargeArtifact[] = []
  let truncated = false

  for (const [index, a] of artifacts.entries()) {
    const matches: ArtifactSearchMatch[] = []
    if (!opts.contentOnly && matcher.test(a.title)) {
      matches.push({ type: 'title', snippet: sanitizeSnippet(a.title) })
    }
    if (!opts.titlesOnly) {
      const mode = getEffectiveRenderMode(a.title, a.render_mode as RenderMode | null)
      if (!isBinaryRenderMode(mode)) {
        const content = loadArtifactContent(db, blobStore, a, skippedLarge)
        if (content != null) {
          matches.push(...scanContentForMatches(content, matcher, maxMatches))
        }
      }
    }
    if (matches.length > 0) {
      results.push({
        artifactId: a.id,
        taskId: a.task_id,
        title: a.title,
        matches,
        updatedAt: a.updated_at
      })
      if (results.length >= limit) {
        truncated = index < artifacts.length - 1
        break
      }
    }
  }

  return { results, scannedCount: artifacts.length, truncated, skippedLarge }
}

/**
 * The current version's bytes as text, or null when there is nothing scannable
 * (no version, oversized, or an unreadable/missing blob — all non-fatal, as in
 * the CLI: one broken artifact must not fail the whole search).
 */
function loadArtifactContent(
  db: DbLike,
  blobStore: BlobStore,
  artifact: ArtifactScanRow,
  skippedLarge: SkippedLargeArtifact[]
): string | null {
  const version = getCurrentVersion(db, artifact.id)
  if (!version) return null
  if (version.size > MAX_SCAN_BYTES) {
    skippedLarge.push({ label: artifact.title, size: version.size })
    return null
  }
  try {
    return readVersionContent(blobStore, version).toString('utf-8')
  } catch {
    return null
  }
}

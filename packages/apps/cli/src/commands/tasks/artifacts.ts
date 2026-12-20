import { Command } from 'commander'
import { ZipArchive } from 'archiver'
import fs from 'fs'
import path from 'path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as StreamWebReadable } from 'node:stream/web'
import { isCoLocatedHub } from '../../local-hub'
import type { ArtifactVersion, DiffResult, PruneReport } from '@slayzone/task-artifacts/shared'
import {
  getExtensionFromTitle,
  getEffectiveRenderMode,
  canExportAsPdf,
  canExportAsPng,
  canExportAsHtml,
  type RenderMode
} from '@slayzone/task-contracts/types'
import {
  apiGet,
  apiPost,
  apiPatch,
  apiDelete,
  apiFetch,
  apiGetStream,
  apiPostStream,
  apiPutStream
} from '../../api'
import { cliAuthor, resolveId } from './_shared'
import type { ArtifactExportFormat } from '@slayzone/task-artifacts/export-html'
import { PREVIEW_DEVICES } from '@slayzone/platform/preview-devices'
import { planTaskDownload, safeFileName } from '@slayzone/task-artifacts/download-plan'
import { saveNew, saveReplacing, type WriteBody } from '../../save-file'

/*
 * Hub/computer split (Wave 3.5): the subcommands below route through api.ts — the
 * hub when configured, else the local app's REST — so they work against a hub on
 * another machine, where the SQLite file simply does not exist:
 *   list        → GET    /api/tasks/:id/artifacts
 *   mkdir       → POST   /api/artifact-folders
 *   rmdir       → DELETE /api/artifact-folders/:id
 *   mvdir       → PATCH  /api/artifact-folders/:id
 *   mv / update → PATCH  /api/artifacts/:id
 *   read        → GET    /api/artifacts/:id/content
 *   create      → POST   /api/artifacts?taskId&title[&folderId&renderMode]  (raw body)
 *   upload      → POST   /api/tasks/:id/artifacts?title=                    (raw body)
 *   delete      → DELETE /api/artifacts/:id
 *   download    → GET    /api/artifacts/:id (metadata) + /api/artifacts/:id/content
 *   search      → GET    /api/artifacts/search?q=…
 *   write       → PUT    /api/artifacts/:id/content   (raw body)
 *   append      → POST   /api/artifacts/:id/content   (raw body)
 *   versions list        → GET    /api/artifacts/:id/versions
 *   versions read        → GET    /api/artifacts/:id/versions/content?ref=
 *   versions diff        → GET    /api/artifacts/:id/versions/diff?a=[&b=]
 *   versions current     → GET    /api/artifacts/:id/versions/current
 *   versions set-current → POST   /api/artifacts/:id/versions/current
 *   versions create      → POST   /api/artifacts/:id/versions
 *   versions rename      → PATCH  /api/artifacts/:id/versions
 *   versions prune       → POST   /api/artifacts/:id/versions/prune
 *
 * CONTENT crosses the wire as a STREAM in both directions, never as a JSON
 * string: an artifact can be a PNG or a PDF, and a JS string is utf-8, so any
 * such hop would replace every invalid byte sequence with U+FFFD. See
 * api.ts's apiGetStream / apiPostStream / apiPutStream.
 *
 * VERSION HISTORY is content-addressed and immutable, and nothing about it is
 * re-implemented here: the routes expose the SAME `task-artifacts:*` domain ops
 * the app uses, including the one shared ref resolver (int / hash prefix / name /
 * `-N` / `HEAD~N`) and the lock/branch rules. What stays client-side is
 * PRESENTATION only — the table header, the `Error [CODE]: …` line, and the
 * TTY-gated diff colors (the hub cannot know whether OUR stdout is a terminal).
 *
 * `--mutate-version` is two query params rather than one, because commander's
 * `[ref]` optional argument is "boolean OR string" and a query string cannot
 * express that unambiguously: bare ⇒ `mutateVersion=1` (autosave onto current),
 * with a ref ⇒ `mutateVersionRef=<ref>` (rewrite that version in place).
 *
 * AUTHORSHIP rides the request. `cliAuthor()` reads the CLI's own
 * `SLAYZONE_AGENT_ID`, which the hub cannot see, so a version written from an
 * agent's terminal would otherwise be attributed to "user".
 *
 * `download --type zip` still ASSEMBLES the archive locally (streaming each
 * member's bytes in over the content route) — a hub-side zip endpoint would be a
 * new capability, not a wiring change. `--type pdf|png|html` are RENDERED HERE, on
 * the machine the CLI runs on: the content streams in over the content route, the
 * shared export document is built from it, and pdf/png rasterise in a local headless
 * browser (see ../../export/export-artifact.ts). The hub writing the file to its OWN
 * disk was wrong for a remote hub and impossible for a standalone one.
 *
 *   path        → GET    /api/artifacts/:id  (reads the `filePath` field)
 *
 * NOTHING in this file opens a database anymore. `path` was the last one: it
 * expanded the id prefix locally and joined a locally-derived artifacts dir, which
 * both required the CLI to know the app's on-disk layout AND silently printed a
 * path from the wrong machine against a remote hub. The hub composes the path now
 * (only it knows its own root) and the CLI refuses to print one when the hub is not
 * co-located.
 */

interface ArtifactRow extends Record<string, unknown> {
  id: string
  task_id: string
  folder_id: string | null
  title: string
  render_mode: string | null
  language: string | null
  order: number
  created_at: string
  updated_at: string
}

interface ArtifactFolderRow extends Record<string, unknown> {
  id: string
  task_id: string
  parent_id: string | null
  name: string
  order: number
  created_at: string
}

function printArtifacts(artifacts: ArtifactRow[], folders?: ArtifactFolderRow[]) {
  if (artifacts.length === 0) {
    console.log('No artifacts.')
    return
  }
  const folderMap = new Map((folders ?? []).map((f) => [f.id, f.name]))
  const idW = 9
  const titleW = 24
  const modeW = 16
  const folderW = 14
  console.log(
    `${'ID'.padEnd(idW)}  ${'TITLE'.padEnd(titleW)}  ${'FOLDER'.padEnd(folderW)}  ${'MODE'.padEnd(modeW)}  CREATED`
  )
  console.log(
    `${'-'.repeat(idW)}  ${'-'.repeat(titleW)}  ${'-'.repeat(folderW)}  ${'-'.repeat(modeW)}  ${'-'.repeat(20)}`
  )
  for (const a of artifacts) {
    const id = a.id.slice(0, 8).padEnd(idW)
    const title = a.title.slice(0, titleW).padEnd(titleW)
    const folder = (a.folder_id ? (folderMap.get(a.folder_id) ?? '?') : '')
      .slice(0, folderW)
      .padEnd(folderW)
    const mode = getEffectiveRenderMode(a.title, a.render_mode as RenderMode | null).padEnd(modeW)
    const created = a.created_at.slice(0, 19)
    console.log(`${id}  ${title}  ${folder}  ${mode}  ${created}`)
  }
}

function printArtifactTree(artifacts: ArtifactRow[], folders: ArtifactFolderRow[]) {
  if (artifacts.length === 0 && folders.length === 0) {
    console.log('No artifacts.')
    return
  }
  // Group: parentId -> children
  const childFolders = new Map<string | null, ArtifactFolderRow[]>()
  for (const f of folders) {
    const arr = childFolders.get(f.parent_id) ?? []
    arr.push(f)
    childFolders.set(f.parent_id, arr)
  }
  const artifactsByFolder = new Map<string | null, ArtifactRow[]>()
  for (const a of artifacts) {
    const arr = artifactsByFolder.get(a.folder_id) ?? []
    arr.push(a)
    artifactsByFolder.set(a.folder_id, arr)
  }

  function printLevel(parentId: string | null, indent: string) {
    const subFolders = childFolders.get(parentId) ?? []
    for (const f of subFolders) {
      console.log(`${indent}${f.name}/  (${f.id.slice(0, 8)})`)
      printLevel(f.id, indent + '  ')
    }
    const subArtifacts = artifactsByFolder.get(parentId) ?? []
    for (const a of subArtifacts) {
      console.log(`${indent}${a.title}  (${a.id.slice(0, 8)})`)
    }
  }

  printLevel(null, '')
}

/** A link of the task's list (`linked.links`): another task's entry shown in this one. */
interface ArtifactLinkRow {
  id: string
  artifact_id: string | null
  folder_id: string | null
  source_task_id: string
  source_task_title: string
}

interface LinkedEntries {
  links: ArtifactLinkRow[]
  artifacts: ArtifactRow[]
  folders: ArtifactFolderRow[]
}

/** The Linked section of `list`: other tasks' entries this task shows (`link`). */
function printLinked(linked: LinkedEntries | undefined, tree: boolean): void {
  if (!linked || linked.links.length === 0) return
  console.log('')
  console.log("Linked (other tasks' entries shown here; `unlink <id>` to remove):")
  const artifactById = new Map(linked.artifacts.map((a) => [a.id, a]))
  const folderById = new Map(linked.folders.map((f) => [f.id, f]))
  for (const link of linked.links) {
    const from = `from ${link.source_task_id.slice(0, 8)}  ${link.source_task_title}`
    if (link.artifact_id) {
      const a = artifactById.get(link.artifact_id)
      if (a) console.log(`  ${a.title}  (${a.id.slice(0, 8)})  ${from}`)
      continue
    }
    const f = link.folder_id ? folderById.get(link.folder_id) : undefined
    if (!f) continue
    console.log(`  ${f.name}/  (${f.id.slice(0, 8)})  ${from}`)
    if (!tree) continue
    const printLevel = (parentId: string, indent: string): void => {
      for (const sub of linked.folders.filter((x) => x.parent_id === parentId)) {
        console.log(`${indent}${sub.name}/  (${sub.id.slice(0, 8)})`)
        printLevel(sub.id, indent + '  ')
      }
      for (const a of linked.artifacts.filter((x) => x.folder_id === parentId))
        console.log(`${indent}${a.title}  (${a.id.slice(0, 8)})`)
    }
    printLevel(f.id, '    ')
  }
}

/**
 * The route's `code` for "artifact row exists, its working copy does not". `read`
 * and `download --type zip` both treat that as a non-error (print nothing / skip
 * the member) — behavior they had when they checked `fs.existsSync` themselves.
 */
const ARTIFACT_FILE_MISSING = 'ARTIFACT_FILE_MISSING'

/**
 * stdin as a web stream, for a streamed request body.
 *
 * The TTY guard is the same one the former buffering `readStdin` had: `create`,
 * `write` and `append` all require piped content, and a bare invocation in a
 * terminal would otherwise hang waiting on a keyboard.
 */
function stdinStream(): ReadableStream<Uint8Array> {
  if (process.stdin.isTTY) {
    console.error('No content provided. Pipe content via stdin.')
    process.exit(1)
  }
  return Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>
}

/**
 * `--mutate-version` as query params for the content routes.
 *
 * commander gives `[ref]` three values — absent, `true` (bare flag), or a string
 * — and a single query param cannot round-trip that: `mutateVersion=true` is
 * indistinguishable from a version literally NAMED "true". So the two modes are
 * two params, and the route reads them as the distinct operations they are:
 *   bare      → `mutateVersion=1`         autosave onto current (auto-branches if locked)
 *   with ref  → `mutateVersionRef=<ref>`  rewrite that version in place (lock bypass)
 *
 * `authorType`/`authorId` carry `cliAuthor()`, which reads OUR
 * `SLAYZONE_AGENT_ID` — invisible to the hub, so without this every
 * agent-authored version would be recorded as user-authored.
 */
function versionWriteQuery(mutateVersion: boolean | string | undefined): URLSearchParams {
  const query = new URLSearchParams()
  if (typeof mutateVersion === 'string') query.set('mutateVersionRef', mutateVersion)
  else if (mutateVersion === true) query.set('mutateVersion', '1')
  return withAuthorParams(query)
}

/** Add the CLI's author context to a query string (see versionWriteQuery). */
function withAuthorParams(query: URLSearchParams): URLSearchParams {
  const author = cliAuthor()
  if (author.type) query.set('authorType', author.type)
  if (author.id) query.set('authorId', author.id)
  return query
}

/**
 * The CLI's author context as a JSON body fragment (for the versions routes).
 * Same reason as {@link withAuthorParams}, different encoding.
 */
function authorBody(): { authorType?: string; authorId?: string } {
  const author = cliAuthor()
  if (!author.type) return {}
  return { authorType: author.type, ...(author.id ? { authorId: author.id } : {}) }
}

/*
 * Version-operation FAILURES need no per-call handling any more. Each route
 * answers 400 with `error` already formatted as `Error [CODE]: message` — the
 * exact line this file printed from its local `isVersionError(err)` branch — and
 * api.ts's failure path prints `error` verbatim then exits 1. So the wording and
 * the exit code survive without a single try/catch here.
 */

/** A file as a web stream, for a streamed request body (constant memory). */
function fileStream(filePath: string): ReadableStream<Uint8Array> {
  return Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream<Uint8Array>
}

/**
 * Pipe a response body to stdout.
 *
 * `end: false` keeps the pipeline from closing the shared stdout handle.
 *
 * EPIPE is swallowed: `slay … read <big-artifact> | head` closes the pipe early,
 * which is normal use, not an error — `cat` exits quietly there too. (The old
 * single `process.stdout.write(buffer)` crashed with an unhandled 'error' event
 * and a full stack trace, so this is strictly quieter than before.)
 */
async function streamToStdout(body: ReadableStream<Uint8Array>): Promise<void> {
  try {
    await pipeline(Readable.fromWeb(body as StreamWebReadable), process.stdout, { end: false })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'EPIPE') throw err
  }
}

/**
 * Focus the freshly-created artifact in a running app — best-effort, as before.
 *
 * Replaces a direct `postJson(getServerPort(), …)`: that read the port out of the
 * DB, which is exactly what a remote hub cannot offer. `apiFetch` reuses the
 * resolved hub/app target and, unlike `apiPost`, does not exit on a non-2xx — so
 * a host that cannot focus anything still leaves the created artifact alone.
 *
 * No separate `notifyApp()`: the create/upload routes already call
 * `notifyRenderer()` themselves (as does this one), which is why the other
 * converted commands dropped it too.
 */
async function openArtifactInApp(artifactId: string, open: boolean | undefined): Promise<void> {
  // `--open` / `--no-open` decide. Without either, under a chat agent
  // (`SLAYZONE_AGENT_SURFACE=chat`) the app decides: a chat already shows the new
  // artifact inline, so it opens the panel too only if the user's "Open new
  // artifacts in panel" is on. Anywhere else: open.
  if (open === false) return
  const fromChatAgent = open === undefined && process.env.SLAYZONE_AGENT_SURFACE === 'chat'
  await apiFetch(`/api/open-artifact/${encodeURIComponent(artifactId)}`, {
    method: 'POST',
    ...(fromChatAgent
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fromChatAgent }) }
      : {})
  })
}

/**
 * A zip entry whose bytes stopped arriving partway (the hub dropped the connection,
 * or it failed mid-body): names the entry, and the lower-level cause undici hides
 * behind its bare `terminated`.
 */
function entryDownloadError(entryPath: string, err: Error): Error {
  const cause = err.cause instanceof Error ? `: ${err.cause.message}` : ''
  return new Error(
    `Downloading "${entryPath}" from the hub failed partway (${err.message}${cause}). Nothing was saved.`,
    { cause: err }
  )
}

/**
 * Where a download lands. `--output`: that path, replacing what is there (the person
 * chose it). Otherwise `name` in the cwd, numbered `name (2).ext` when taken — the
 * name comes from a title, so it must never overwrite (or write through a symlink to)
 * a file that happens to share it. Either way the bytes land whole or not at all
 * (see save-file.ts). Returns the final path.
 */
function saveDownload(output: string | undefined, name: string, write: WriteBody): Promise<string> {
  return output ? saveReplacing(path.resolve(output), write) : saveNew(process.cwd(), name, write)
}

function getAvailableExportTypes(mode: RenderMode): string[] {
  const types = ['raw']
  if (canExportAsPdf(mode)) types.push('pdf')
  if (canExportAsPng(mode)) types.push('png')
  if (canExportAsHtml(mode)) types.push('html')
  return types
}

/**
 * The search RESULT shape, unchanged from when this command scanned sqlite +
 * the blob store itself — `--json` prints this array verbatim, so it is a
 * contract. The scan now happens on the hub (GET /api/artifacts/search), which
 * is the only host that can read the blob store; what stays here is the
 * PRESENTATION of the results.
 */
interface SearchMatch {
  type: 'title' | 'content'
  line?: number
  snippet: string
  contextBefore?: string | null
  contextAfter?: string | null
}

interface SearchResult {
  artifactId: string
  taskId: string
  title: string
  matches: SearchMatch[]
}

/** What the route reports alongside the results, feeding the human footer. */
interface SearchReport {
  results: SearchResult[]
  scannedCount: number
  truncated: boolean
  skippedLarge: { label: string; size: number }[]
}

function printSearchResultsHuman(
  results: SearchResult[],
  scannedCount: number,
  truncated: boolean
): void {
  if (results.length === 0) {
    console.log('No matches.')
    return
  }
  let totalMatches = 0
  for (const r of results) {
    totalMatches += r.matches.length
    console.log(`${r.artifactId.slice(0, 8)}  ${r.title}  (task: ${r.taskId.slice(0, 8)})`)
    for (const m of r.matches) {
      if (m.type === 'title') {
        console.log(`  title: ${m.snippet}`)
      } else {
        if (m.contextBefore != null) console.log(`  L${(m.line ?? 0) - 1}:   ${m.contextBefore}`)
        console.log(`  L${m.line}: > ${m.snippet}`)
        if (m.contextAfter != null) console.log(`  L${(m.line ?? 0) + 1}:   ${m.contextAfter}`)
      }
    }
    console.log('')
  }
  let footer = `Found ${results.length} artifact${results.length === 1 ? '' : 's'} (${totalMatches} match${totalMatches === 1 ? '' : 'es'}). Scanned ${scannedCount} artifact${scannedCount === 1 ? '' : 's'}.`
  if (truncated) footer += ' (limit reached; increase --limit for more)'
  console.log(footer)
}

function printSearchResultsJson(results: SearchResult[]): void {
  console.log(JSON.stringify(results, null, 2))
}

/**
 * What the owner-addressed subcommands (list, search, create, upload, mkdir, download
 * --type zip) work on: a task's artifacts (`slay tasks artifacts`, the task from
 * `--task` or `$SLAYZONE_TASK_ID`) or a view's (`slay views artifacts`, the view from
 * `--view`: one of the caller's views by id or name). Every other subcommand names an
 * artifact or folder by id, and a view's are artifacts like any other.
 */
export type ArtifactsOwner = 'task' | 'view'

/** The owner routes of `owner` (docs: api/http/rest-api/views/artifacts.ts). */
function ownerRoutes(owner: ArtifactsOwner, ref: string) {
  const id = encodeURIComponent(ref)
  return owner === 'task'
    ? {
        list: `/api/tasks/${id}/artifacts`,
        create: (q: URLSearchParams) => {
          q.set('taskId', ref)
          return `/api/artifacts?${q}`
        },
        upload: (title: string) => `/api/tasks/${id}/artifacts?title=${encodeURIComponent(title)}`,
        mkdir: { path: '/api/artifact-folders', body: { taskId: ref } as Record<string, unknown> }
      }
    : {
        list: `/api/views/${id}/artifacts`,
        create: (q: URLSearchParams) => `/api/views/${id}/artifacts?${q}`,
        upload: (title: string) => `/api/views/${id}/artifacts?title=${encodeURIComponent(title)}`,
        mkdir: { path: `/api/views/${id}/artifact-folders`, body: {} as Record<string, unknown> }
      }
}

export function artifactsSubcommand(owner: ArtifactsOwner = 'task'): Command {
  const isTask = owner === 'task'
  // Deprecated alias: `slay tasks assets` still works for one release.
  if (isTask && process.argv[3] === 'assets') {
    console.error(
      '[deprecated] `slay tasks assets` is deprecated. Use `slay tasks artifacts`. Will be removed next release.'
    )
  }

  const cmd = new Command('artifacts')
    .description(isTask ? 'Manage task artifacts' : "Manage a view's artifacts")
    .showSuggestionAfterError(true)
    .showHelpAfterError(true)
  if (isTask) cmd.alias('assets')

  /** `--task <id>` (optional: `$SLAYZONE_TASK_ID`), or `--view <view>` (required). */
  const withOwner = (c: Command, purpose = ''): Command =>
    isTask
      ? c.option('--task <id>', `Task ID${purpose} (or $SLAYZONE_TASK_ID)`)
      : c.requiredOption('--view <view>', `View${purpose}: its id or name (slay views list)`)
  /** The owner a subcommand works on: the task (env fallback) or the view as named. */
  const ownerOf = async (opts: { task?: string; view?: string }): Promise<string> =>
    isTask ? resolveId(opts.task) : (opts.view as string)

  // slay tasks artifacts list <taskId> · slay views artifacts list <view>
  cmd
    .command(isTask ? 'list <taskId>' : 'list <view>')
    .description(isTask ? 'List artifacts for a task' : "List a view's artifacts")
    .option('--json', 'Output as JSON')
    .option('--tree', 'Show as indented tree')
    .action(async (ref: string, opts) => {
      // GET /api/tasks/:id/artifacts resolves the task by id prefix and returns
      // both lists ordered by "order", created_at — same rows/shape the direct
      // sqlite read produced (SELECT *), so JSON/tree/table output is unchanged.
      // A view's listing (GET /api/views/:view/artifacts) has the same two lists.
      // A task's listing also carries `linked`: other tasks' entries it shows.
      const { data } = await apiGet<{
        ok: true
        data: { folders: ArtifactFolderRow[]; artifacts: ArtifactRow[]; linked?: LinkedEntries }
      }>(ownerRoutes(owner, ref).list)
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2))
      } else if (opts.tree) {
        printArtifactTree(data.artifacts, data.folders)
        printLinked(data.linked, true)
      } else {
        printArtifacts(data.artifacts, data.folders)
        printLinked(data.linked, false)
      }
    })

  // slay tasks artifacts read <artifactId>
  cmd
    .command('read <artifactId>')
    .description('Output artifact content to stdout')
    .action(async (artifactId: string) => {
      // GET /api/artifacts/:id/content resolves the id prefix and streams the
      // working-copy file. Bytes go to stdout through a pipeline — never through
      // a string — so an image/pdf artifact is emitted byte-exact, exactly as the
      // old `readFileSync(fp)` branch did. (The former utf-8 branch for text was
      // a no-op round-trip: writing a decoded string re-encodes to the same bytes.)
      //
      // ARTIFACT_FILE_MISSING is passed through rather than treated as an error:
      // a row whose working copy is absent has always printed NOTHING and exited
      // 0 here (the old `if (!fs.existsSync(fp)) return`).
      const { body } = await apiGetStream(
        `/api/artifacts/${encodeURIComponent(artifactId)}/content`,
        [ARTIFACT_FILE_MISSING]
      )
      if (!body) return
      await streamToStdout(body)
    })

  // slay tasks artifacts search <query>
  const search = cmd
    .command('search <query>')
    .description(
      isTask
        ? 'Search artifact titles and contents'
        : "Search a view's artifact titles and contents"
    )
  withOwner(search)
  if (isTask) search.option('--all-tasks', 'Search across every task (overrides --task / env)')
  search
    .option('--folder <id>', isTask ? 'Filter by folder (requires --task)' : 'Filter by folder')
    .option('--titles-only', 'Match titles only, skip content scan')
    .option('--content-only', 'Match content only, skip title scan')
    .option('--regex', 'Treat <query> as a JS RegExp')
    .option('--case-sensitive', 'Case-sensitive match (default: insensitive)')
    .option('--limit <n>', 'Max artifacts in result', '50')
    .option('--max-matches <n>', 'Max content matches per artifact', '20')
    .option('--json', 'Output as JSON')
    .action(async (query: string, opts) => {
      if (!query.trim()) {
        console.error('Provide a non-empty query.')
        process.exit(1)
      }
      if (opts.titlesOnly && opts.contentOnly) {
        console.error('--titles-only and --content-only are mutually exclusive.')
        process.exit(1)
      }
      if (opts.allTasks && (opts.task || opts.folder)) {
        console.error('--all-tasks cannot combine with --task or --folder.')
        process.exit(1)
      }

      // GET /api/artifacts/search runs the whole scan on the host that owns the
      // blob store — titles AND every in-scope artifact's current-version
      // content, with the same matcher/snippet/limit semantics (the code moved
      // to @slayzone/task-artifacts verbatim). The three contradiction checks
      // above stay here so they still fail BEFORE any request, and the route
      // re-asserts them with identical wording for direct callers.
      const query$ = new URLSearchParams({ q: query })
      if (!isTask) {
        query$.set('viewId', opts.view)
      } else if (opts.allTasks) {
        query$.set('allTasks', '1')
      } else {
        query$.set('taskId', await resolveId(opts.task))
      }
      if (opts.folder) query$.set('folderId', opts.folder)
      if (opts.titlesOnly) query$.set('titlesOnly', '1')
      if (opts.contentOnly) query$.set('contentOnly', '1')
      if (opts.regex) query$.set('regex', '1')
      if (opts.caseSensitive) query$.set('caseSensitive', '1')
      query$.set('limit', opts.limit ?? '50')
      query$.set('maxMatches', opts.maxMatches ?? '20')

      const { data } = await apiGet<{ ok: true; data: SearchReport }>(
        `/api/artifacts/search?${query$}`
      )

      // The oversized-artifact notice stayed on stderr, interleaved with results
      // before; it is now emitted up front (the whole scan finished server-side).
      for (const skipped of data.skippedLarge) {
        process.stderr.write(
          `[skipped large artifact] ${skipped.label} (${(skipped.size / 1_000_000).toFixed(1)}MB)\n`
        )
      }

      if (opts.json) {
        printSearchResultsJson(data.results)
      } else {
        printSearchResultsHuman(data.results, data.scannedCount, data.truncated)
      }
    })

  // slay tasks artifacts create <title>
  withOwner(cmd.command('create <title>').description('Create a new artifact'))
    .option('--folder <id>', 'Folder ID to create artifact in')
    .option('--copy-from <path>', 'Copy content from file')
    .option('--render-mode <mode>', 'Override render mode')
    .option('--open', "Open it in the app (default; under a chat agent, per the user's setting)")
    .option('--no-open', 'Do not open it in the app')
    .option('--json', 'Output as JSON')
    .action(async (title: string, opts) => {
      // POST /api/artifacts with a RAW body: the artifact's bytes ARE the request
      // body (streamed, constant memory), and taskId/title/folderId/renderMode
      // ride the query string — see api.ts apiPostStream for why bytes must never
      // become a JSON string. The route resolves task + folder by id prefix,
      // allocates the folder-scoped "order", writes the file and seeds v1 through
      // the shared artifact store, then pings the renderer.
      //
      // `--copy-from` still short-circuits on a missing file BEFORE any request,
      // so its wording/exit code are unchanged; without it, stdin is required and
      // is now piped straight through rather than buffered.
      // A view's create is the same raw-body create on the view's own route.
      const ownerRef = await ownerOf(opts)
      const query = new URLSearchParams({ title })
      if (opts.folder) query.set('folderId', opts.folder)
      if (opts.renderMode) query.set('renderMode', opts.renderMode)

      let source: ReadableStream<Uint8Array>
      if (opts.copyFrom) {
        if (!fs.existsSync(opts.copyFrom)) {
          console.error(`File not found: ${opts.copyFrom}`)
          process.exit(1)
        }
        source = fileStream(opts.copyFrom)
      } else {
        source = stdinStream()
      }

      const { data: artifact } = await apiPostStream<{ ok: true; data: ArtifactRow }>(
        ownerRoutes(owner, ownerRef).create(query),
        source
      )
      await openArtifactInApp(artifact.id, opts.open)

      if (opts.json) {
        console.log(JSON.stringify(artifact, null, 2))
      } else {
        console.log(`Created: ${artifact.id.slice(0, 8)}  ${artifact.title}`)
      }
    })

  // slay tasks artifacts upload <sourcePath>
  withOwner(cmd.command('upload <sourcePath>').description('Upload a file as an artifact'))
    .option('--title <name>', 'Artifact title (defaults to filename)')
    .option('--open', "Open it in the app (default; under a chat agent, per the user's setting)")
    .option('--no-open', 'Do not open it in the app')
    .option('--json', 'Output as JSON')
    .action(async (sourcePath: string, opts) => {
      // POST /api/tasks/:id/artifacts?title= streams the file as the request body
      // (constant memory) into the shared store's upload op — the same op behind
      // the app's own upload flow, so the row/file/v1-seed are identical. The
      // task-wide "order" allocation matches what this command always did.
      if (!fs.existsSync(sourcePath)) {
        console.error(`File not found: ${sourcePath}`)
        process.exit(1)
      }
      const ownerRef = await ownerOf(opts)
      const title = opts.title ?? path.basename(sourcePath)
      const { data: artifact } = await apiPostStream<{ ok: true; data: ArtifactRow }>(
        ownerRoutes(owner, ownerRef).upload(title),
        fileStream(sourcePath)
      )
      await openArtifactInApp(artifact.id, opts.open)

      if (opts.json) {
        console.log(JSON.stringify(artifact, null, 2))
      } else {
        console.log(`Uploaded: ${artifact.id.slice(0, 8)}  ${artifact.title}`)
      }
    })

  // slay tasks artifacts open <artifactId>
  // Shows an existing artifact in its task's artifacts panel — the one the task
  // already has, never a panel of its own (that is `slay panels layout open
  // artifact`, for when the user asks for one). Always opens: asking is the intent.
  if (isTask)
    cmd
      .command('open <artifactId>')
      .description("Show an artifact in its task's artifacts panel")
      .action(async (artifactId: string) => {
        // An older hub answers `{ ok: true }` alone (and takes only a full id).
        const { data } = await apiPost<{ ok: true; data?: { id: string; title: string } }>(
          `/api/open-artifact/${encodeURIComponent(artifactId)}`,
          {}
        )
        console.log(
          data
            ? `Opened: ${data.id.slice(0, 8)}  ${data.title}`
            : `Opened: ${artifactId.slice(0, 8)}`
        )
      })

  // slay tasks artifacts update <artifactId>
  cmd
    .command('update <artifactId>')
    .description('Update artifact metadata')
    .option('--title <name>', 'New title')
    .option('--render-mode <mode>', 'New render mode')
    .option('--json', 'Output as JSON')
    .action(async (artifactId: string, opts) => {
      // PATCH /api/artifacts/:id resolves the id prefix, writes title/render_mode
      // through the shared artifact store, and — because the on-disk filename
      // derives from the title's extension — performs the working-copy RENAME on
      // the host that owns the file. That is the same store op the app's own
      // rename uses, so a local hub renames exactly as before and a remote one
      // renames its own file instead of this machine's (which has none).
      //
      // The rename is a `renameSync`, not read-as-utf8 + write-as-utf8: the file
      // being moved may be a PNG or a PDF, and a JS string is utf-8.
      //
      // The response echoes the RAW row (`SELECT *`), which is what `--json`
      // always printed — including the version/view columns a parsed shape drops.
      if (!opts.title && !opts.renderMode) {
        console.error('Provide at least one of --title, --render-mode.')
        process.exit(1)
      }
      const body: Record<string, unknown> = {}
      if (opts.title !== undefined) body.title = opts.title
      if (opts.renderMode !== undefined) body.renderMode = opts.renderMode

      const { data } = await apiPatch<{
        ok: true
        data: ArtifactRow & { folderName: string | null }
      }>(`/api/artifacts/${encodeURIComponent(artifactId)}`, body)

      if (opts.json) {
        // `folderName` is the move route's echo, not a stored column — strip it
        // so `--json` stays exactly the artifact row.
        const { folderName: _folderName, ...row } = data
        console.log(JSON.stringify(row, null, 2))
      } else {
        console.log(`Updated: ${data.id.slice(0, 8)}  ${data.title}`)
      }
    })

  // slay tasks artifacts write <artifactId>
  cmd
    .command('write <artifactId>')
    .description('Replace artifact content from stdin')
    .option(
      '--mutate-version [ref]',
      'Bare: autosave to current (auto-branches if locked). With ref: bypass lock and mutate the target version in place'
    )
    .action(async (artifactId: string, opts: { mutateVersion?: boolean | string }) => {
      // PUT /api/artifacts/:id/content with a RAW streamed body: stdin goes
      // straight to the wire, so content that is not valid utf-8 (a piped PNG)
      // stays byte-exact. The route stages the body to a temp file and hands the
      // shared store a `sourcePath`, which writes the working copy AND records
      // the version in ONE transaction — the CLI's own write-then-version pair
      // could previously leave the file ahead of history if it died between them.
      const { data } = await apiPutStream<{
        ok: true
        data: { id: string; title: string; version: ArtifactVersion }
      }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}/content?${versionWriteQuery(opts.mutateVersion)}`,
        stdinStream()
      )
      console.log(`Written: ${data.id.slice(0, 8)}  ${data.title}  v${data.version.version_num}`)
    })

  // slay tasks artifacts append <artifactId>
  cmd
    .command('append <artifactId>')
    .description('Append to artifact content from stdin')
    .option(
      '--mutate-version [ref]',
      'Bare: autosave to current (auto-branches if locked). With ref: bypass lock and mutate the target version in place'
    )
    .action(async (artifactId: string, opts: { mutateVersion?: boolean | string }) => {
      // POST (not PUT) on the same path means APPEND. The route appends the
      // streamed bytes to the working copy and versions the resulting WHOLE file
      // — the same two steps this command did locally, now atomic and on the host
      // that owns the file. Streamed for the same binary-safety reason as `write`.
      const { data } = await apiPostStream<{
        ok: true
        data: { id: string; title: string; version: ArtifactVersion }
      }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}/content?${versionWriteQuery(opts.mutateVersion)}`,
        stdinStream()
      )
      console.log(`Appended: ${data.id.slice(0, 8)}  ${data.title}  v${data.version.version_num}`)
    })

  // slay tasks artifacts delete <artifactId>
  cmd
    .command('delete <artifactId>')
    .description('Delete an artifact')
    .action(async (artifactId: string) => {
      // DELETE /api/artifacts/:id resolves the id prefix (404/400 parity, same
      // `Ambiguous artifact id` wording), unlinks the working file, deletes the
      // row, and pings the renderer. It echoes `{ id, title }` so the human line
      // is unchanged without a second lookup.
      const { data: artifact } = await apiDelete<{
        ok: true
        data: { id: string; title: string }
      }>(`/api/artifacts/${encodeURIComponent(artifactId)}`)
      console.log(`Deleted: ${artifact.id.slice(0, 8)}  ${artifact.title}`)
    })

  // slay tasks artifacts path <artifactId>
  cmd
    .command('path <artifactId>')
    .description('Print artifact file path')
    .action(async (artifactId: string) => {
      // GET /api/artifacts/:id resolves the prefix and returns `filePath` composed
      // against the HUB's own storage root. Composing it here needed a local DB read
      // plus a locally-derived artifacts dir — and printed a path from the wrong
      // machine, silently, whenever the hub was remote.
      const { data } = await apiGet<{ ok: true; data: ArtifactRow & { filePath: string } }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}`
      )
      // A path only means something on the filesystem that holds it. `/health`
      // reports the hub's root, so a hub that is not this machine is refused rather
      // than answered with a path nothing here can open.
      const local = await isCoLocatedHub()
      if (!local) {
        console.error(
          `Refusing to print a path for a hub on another machine — ${data.filePath} exists there, not here.\n` +
            `Use \`slay ${owner}s artifacts read ${artifactId}\` to get the content, or ` +
            `\`download\` to write it locally.`
        )
        process.exit(1)
      }
      process.stdout.write(data.filePath)
    })

  // slay tasks artifacts mkdir <name>
  withOwner(cmd.command('mkdir <name>').description('Create a folder'))
    .option('--parent <id>', 'Parent folder ID')
    .option('--json', 'Output as JSON')
    .action(async (name: string, opts) => {
      // POST /api/artifact-folders resolves the task + optional parent by id
      // prefix, allocates the next "order", and returns the created folder row
      // (parseFolder shape) — same fields the direct insert echoed in --json.
      // resolveId keeps the $SLAYZONE_TASK_ID / session-id env fallback.
      const { mkdir } = ownerRoutes(owner, await ownerOf(opts))
      const { data: folder } = await apiPost<{ ok: true; data: ArtifactFolderRow }>(mkdir.path, {
        ...mkdir.body,
        name,
        parentId: opts.parent
      })
      if (opts.json) {
        console.log(JSON.stringify(folder, null, 2))
      } else {
        console.log(`Created folder: ${folder.id.slice(0, 8)}  ${name}`)
      }
    })

  // slay tasks artifacts rmdir <folderId>
  cmd
    .command('rmdir <folderId>')
    .description('Delete a folder (artifacts move to root)')
    .option('--json', 'Output as JSON')
    .action(async (folderId: string, opts) => {
      // DELETE /api/artifact-folders/:id resolves the id prefix (404/400 parity)
      // and returns the deleted folder's { id, name }. Contained artifacts fall
      // back to root via the ON DELETE SET NULL fk — same as the raw DELETE.
      const { data: folder } = await apiDelete<{ ok: true; data: { id: string; name: string } }>(
        `/api/artifact-folders/${encodeURIComponent(folderId)}`
      )
      if (opts.json) {
        console.log(JSON.stringify({ deleted: folder.id, name: folder.name }))
      } else {
        console.log(`Deleted folder: ${folder.id.slice(0, 8)}  ${folder.name}`)
      }
    })

  // slay tasks artifacts mvdir <folderId>
  cmd
    .command('mvdir <folderId>')
    .description('Move a folder to another parent (or root)')
    .requiredOption('--parent <id>', 'Target parent folder ID, or "root" for top level')
    .option('--json', 'Output as JSON')
    .action(async (folderId: string, opts) => {
      // PATCH /api/artifact-folders/:id resolves the folder + target parent by id
      // prefix, enforces the same descendant-cycle guard, moves the folder, and
      // echoes the target's `parentName` (null for "root") for the human line.
      const { data } = await apiPatch<{
        ok: true
        data: ArtifactFolderRow & { parentName: string | null }
      }>(`/api/artifact-folders/${encodeURIComponent(folderId)}`, { parentId: opts.parent })
      const targetName = data.parentName ?? 'root'
      if (opts.json) {
        console.log(JSON.stringify({ id: data.id, parent_id: data.parent_id }))
      } else {
        console.log(`Moved folder: ${data.id.slice(0, 8)} -> ${targetName}`)
      }
    })

  // slay tasks artifacts mv <artifactId>
  cmd
    .command('mv <artifactId>')
    .description('Move artifact to a folder (or root)')
    .requiredOption('--folder <id>', 'Target folder ID, or "root" for top level')
    .option('--json', 'Output as JSON')
    .action(async (artifactId: string, opts) => {
      // PATCH /api/artifacts/:id resolves the artifact + target folder by id
      // prefix, updates folder_id + updated_at, and echoes the target folder's
      // `folderName` (null for "root") for the human line.
      const { data } = await apiPatch<{
        ok: true
        data: ArtifactRow & { folderName: string | null }
      }>(`/api/artifacts/${encodeURIComponent(artifactId)}`, { folderId: opts.folder })
      const targetName = data.folderName ?? 'root'
      if (opts.json) {
        console.log(JSON.stringify({ id: data.id, folder_id: data.folder_id }))
      } else {
        console.log(`Moved: ${data.id.slice(0, 8)} -> ${targetName}`)
      }
    })

  // slay tasks artifacts move-to-task <destTaskId> [entryIds...] (a task's only)
  if (isTask)
    cmd
      .command('move-to-task <destTaskId> [entryIds...]')
      .addHelpText(
        'after',
        `
Entry IDs are artifact or folder IDs (prefixes ok); a folder moves with everything in it.
Examples:
  slay tasks artifacts move-to-task <dest> --all --from <src>
  slay tasks artifacts move-to-task <dest> <artifactId> <folderId> --into <destFolderId>`
      )
      .description(
        'Move artifacts and folders (with their contents) to another task, keeping ids, versions and artifact: links'
      )
      .option('--all', 'Move every top-level artifact and folder of the source task')
      .option(
        '--from <taskId>',
        "Source task (default: the entries' task, or $SLAYZONE_TASK_ID with --all)"
      )
      .option('--into <folderId>', 'Destination folder in the target task (default: top level)')
      .option('--json', 'Output as JSON')
      .action(async (destTaskId: string, entryIds: string[], opts) => {
        const sourceTaskId: string | undefined =
          opts.from ?? (opts.all ? process.env.SLAYZONE_TASK_ID : undefined)
        if (opts.all && !sourceTaskId) {
          console.error('--all needs --from <taskId> (or $SLAYZONE_TASK_ID)')
          process.exit(1)
        }
        if (!opts.all && entryIds.length === 0) {
          console.error('Name artifact/folder IDs to move, or pass --all')
          process.exit(1)
        }
        const { data } = await apiPost<{
          ok: true
          data: {
            artifacts: ArtifactRow[]
            folders: ArtifactFolderRow[]
            destTaskId: string
            destTaskTitle: string
          }
        }>('/api/artifacts/move', {
          destTaskId,
          ...(sourceTaskId ? { sourceTaskId } : {}),
          entryIds,
          destFolderId: opts.into ?? null,
          all: opts.all === true
        })
        if (opts.json) {
          console.log(JSON.stringify(data))
        } else {
          console.log(
            `Moved ${data.artifacts.length} artifact(s), ${data.folders.length} folder(s) -> ${data.destTaskId.slice(0, 8)}  ${data.destTaskTitle}`
          )
        }
      })

  // slay tasks artifacts link / unlink (a task's only: a view has no links)
  if (isTask) {
    cmd
      .command('link <entryIds...>')
      .addHelpText(
        'after',
        `
Shows other tasks' artifacts or folders in a task (default: $SLAYZONE_TASK_ID): the same
entry, live (edits, versions and new files in a linked folder show in both), still owned
by its own task. Entry IDs are artifact or folder IDs (prefixes ok). Any two tasks can
link; parent and subtask are the usual case.
Examples:
  slay tasks artifacts link <parentSpecId>                 # show a parent's spec in this task
  slay tasks artifacts link <specId> <folderId> --task <subtaskId>`
      )
      .description("Show other tasks' artifacts or folders in a task (a live link, not a copy)")
      .option('--task <id>', 'Task that shows them (or $SLAYZONE_TASK_ID)')
      .option('--json', 'Output as JSON')
      .action(async (entryIds: string[], opts) => {
        const taskId = await resolveId(opts.task)
        const { data } = await apiPost<{
          ok: true
          data: { linked: number; links: ArtifactLinkRow[]; taskId: string; taskTitle: string }
        }>('/api/artifacts/link', { taskId, entryIds })
        if (opts.json) {
          console.log(JSON.stringify(data))
        } else {
          console.log(
            `Linked ${data.links.length} entr${data.links.length === 1 ? 'y' : 'ies'} -> ${data.taskId.slice(0, 8)}  ${data.taskTitle}${data.linked < data.links.length ? ` (${data.links.length - data.linked} already linked)` : ''}`
          )
        }
      })

    cmd
      .command('unlink <entryIds...>')
      .description(
        'Stop showing linked entries in a task (the entries themselves stay in their own task)'
      )
      .option('--task <id>', 'Task that shows them (or $SLAYZONE_TASK_ID)')
      .option('--json', 'Output as JSON')
      .action(async (entryIds: string[], opts) => {
        const taskId = await resolveId(opts.task)
        const { data } = await apiPost<{
          ok: true
          data: { unlinked: number; taskId: string; taskTitle: string }
        }>('/api/artifacts/unlink', { taskId, entryIds })
        if (opts.json) {
          console.log(JSON.stringify(data))
        } else {
          console.log(
            `Unlinked ${data.unlinked} entr${data.unlinked === 1 ? 'y' : 'ies'} from ${data.taskId.slice(0, 8)}  ${data.taskTitle}`
          )
        }
      })
  }

  // slay tasks artifacts download [artifactId]
  cmd
    .command('download [artifactId]')
    .description('Download an artifact in a given format')
    .option('--type <type>', 'Export type: raw, pdf, png, html, zip', 'raw')
    .option(
      '--output <path>',
      'Output file path, replaced if it exists (default: ./<filename>, numbered "<name> (2).<ext>" if taken)'
    )
    .option(
      isTask ? '--task <id>' : '--view <view>',
      isTask ? 'Task ID for zip (or $SLAYZONE_TASK_ID)' : 'View for zip: its id or name'
    )
    .option('--browser <path>', 'pdf/png: Chrome/Chromium/Edge executable to render with')
    .option(
      '--install-browser',
      'pdf/png: if no browser is found, download headless Chromium (~100 MB, once)'
    )
    .option('--json', 'Output as JSON')
    .addHelpText(
      'after',
      `
Download Types by Render Mode:
  raw   — always available (copies original file)
  pdf   — markdown, code, html, svg, mermaid
  png   — svg, mermaid
  html  — markdown, code, mermaid
  zip   — all artifacts in ${isTask ? 'the task' : 'the view'} (no artifactId needed)

pdf/png/html are rendered on this machine. html needs nothing else; pdf/png use a
local headless browser: --browser <path>, else an installed Chrome, Chromium, Edge
or Brave, else Chromium from an earlier --install-browser (kept in the user cache).
`
    )
    .action(async (artifactId: string | undefined, opts) => {
      const validTypes = ['raw', 'pdf', 'png', 'html', 'zip']
      if (!validTypes.includes(opts.type)) {
        console.error(`Invalid type "${opts.type}". Valid types: ${validTypes.join(', ')}`)
        process.exit(1)
      }

      // --- ZIP: task-level ---
      if (opts.type === 'zip') {
        // The task's artifact + folder lists come from GET /api/tasks/:id/artifacts
        // (same rows the direct SELECTs returned, ordered by "order"), and each
        // file's BYTES stream in from GET /api/artifacts/:id/content. The archive
        // is still assembled locally — a hub-side zip route would be a new
        // capability, out of this slice's scope — but nothing reads the hub's disk
        // or DB any more, so a remote hub works.
        if (!isTask && !opts.view) {
          console.error('--type zip needs --view <view>')
          process.exit(1)
        }
        const { data } = await apiGet<{
          ok: true
          data: { folders: ArtifactFolderRow[]; artifacts: ArtifactRow[] }
        }>(ownerRoutes(owner, await ownerOf(opts)).list)
        const { artifacts, folders } = data

        if (artifacts.length === 0) {
          console.error('No artifacts to download.')
          process.exit(1)
        }

        // Entry names from the shared planner (desktop and web use it too): titles
        // and folder names are free text, so every entry is `/`-separated plain
        // segments legal on every OS (no `..`, drive, backslash or reserved name — nothing
        // that could escape wherever the zip is extracted), and duplicates are
        // numbered `name (2).ext` instead of becoming two entries with one name.
        const plan = planTaskDownload(folders, artifacts)

        const outputPath = await saveDownload(opts.output, 'artifacts.zip', async (output) => {
          const archive = new ZipArchive({ zlib: { level: 9 } })
          // Fails as soon as the archive or the output does (disk full, an unwritable
          // target, a dropped body): every wait below is raced against it, so such a
          // failure ends the download at once instead of leaving `finalize()` waiting
          // on a destroyed archive forever.
          const written = pipeline(archive, output)
          written.catch(() => undefined)
          const orFail = <T>(p: Promise<T>): Promise<T> => Promise.race([p, written.then(() => p)])
          let body: Readable | undefined
          try {
            for (const entry of plan) {
              // A row whose working copy is absent was SKIPPED before (`if
              // (!fs.existsSync(fp)) continue`) — the pass-through code preserves that
              // rather than failing the whole archive.
              const res = await orFail(
                apiGetStream(`/api/artifacts/${encodeURIComponent(entry.artifactId)}/content`, [
                  ARTIFACT_FILE_MISSING
                ])
              )
              if (!res.body) continue
              const source = Readable.fromWeb(res.body as StreamWebReadable)
              body = source
              // One entry at a time: the next is fetched once this one is in the
              // archive, so a large task never holds every response open at once, and
              // nothing more is fetched after a failure. A body that fails partway
              // (the hub drops the connection) fails the download here: archiver
              // does not listen to its sources' errors, so unheard it would crash
              // `slay` with an unhandled 'error' and never emit 'entry'.
              const added = new Promise<void>((resolve, reject) => {
                const onError = (err: Error): void => {
                  archive.off('entry', onEntry)
                  reject(entryDownloadError(entry.path, err))
                }
                const onEntry = (): void => {
                  source.off('error', onError)
                  resolve()
                }
                source.once('error', onError)
                archive.once('entry', onEntry)
              })
              // Only awaited below; a failure after another one ended the download
              // must not surface as an unhandled rejection.
              added.catch(() => undefined)
              archive.append(source, { name: entry.path })
              await orFail(added)
              body = undefined
            }
            await orFail(archive.finalize())
            await written
          } catch (err) {
            archive.abort()
            // An unread response keeps its connection (and `slay`) alive.
            body?.destroy()
            throw err
          }
        })

        if (opts.json) {
          console.log(
            JSON.stringify(
              isTask
                ? { path: outputPath, type: 'zip', taskId: artifacts[0].task_id }
                : { path: outputPath, type: 'zip', view: opts.view }
            )
          )
        } else {
          console.log(outputPath)
        }
        return
      }

      // --- Non-zip: artifactId required ---
      if (!artifactId) {
        console.error(
          `Artifact ID required for --type ${opts.type}. Use --type zip for ${owner}-level download.`
        )
        process.exit(1)
      }

      // The artifact row (title + render_mode) drives the default output filename,
      // the export-capability check (with its "available types" hint) and which
      // export document is built. GET /api/artifacts/:id resolves the id prefix and
      // returns the raw row.
      const { data: artifact } = await apiGet<{ ok: true; data: ArtifactRow }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}`
      )

      const mode = getEffectiveRenderMode(artifact.title, artifact.render_mode as RenderMode | null)

      // --- RAW ---
      if (opts.type === 'raw') {
        // Stream GET /api/artifacts/:id/content straight to the output file —
        // byte-exact and constant-memory, replacing the local `copyFileSync`.
        const { body } = await apiGetStream(
          `/api/artifacts/${encodeURIComponent(artifact.id)}/content`
        )
        // No --output: the title's name in the cwd, never a path the title spells out.
        const outputPath = await saveDownload(
          opts.output,
          safeFileName(artifact.title, artifact.id),
          (out) => pipeline(Readable.fromWeb(body as StreamWebReadable), out)
        )

        if (opts.json) {
          console.log(JSON.stringify({ path: outputPath, type: 'raw', artifactId: artifact.id }))
        } else {
          console.log(outputPath)
        }
        return
      }

      // --- PDF / PNG / HTML: rendered locally ---
      const available = getAvailableExportTypes(mode)
      if (!available.includes(opts.type)) {
        console.error(
          `Cannot export "${artifact.title}" (${mode}) as ${opts.type}.\nAvailable types for ${mode}: ${available.join(', ')}`
        )
        process.exit(1)
      }

      const { body } = await apiGetStream(
        `/api/artifacts/${encodeURIComponent(artifact.id)}/content`
      )
      // Every exportable mode is a text format; decode as the editor does (utf-8).
      const content = Buffer.from(await new Response(body).arrayBuffer()).toString('utf8')

      // Loaded on demand: the export path (marked, the inlined mermaid build, the
      // browser driver) costs every other `slay` command nothing at startup.
      const { exportArtifact, exportBaseName } = await import('../../export/export-artifact')
      let bytes: Buffer
      try {
        bytes = await exportArtifact({
          type: opts.type as ArtifactExportFormat,
          content,
          mode,
          title: artifact.title,
          browser: opts.browser,
          installBrowser: opts.installBrowser === true
        })
      } catch (err) {
        console.error((err as Error).message)
        process.exit(1)
      }

      const ext = opts.type
      // No --output: the title's name with the export's extension, made safe as ONE
      // name (extension included, so the result stays within the 255-byte limit).
      const outputPath = await saveDownload(
        opts.output,
        safeFileName(`${exportBaseName(artifact.title)}.${ext}`, `${artifact.id}.${ext}`),
        (out) => pipeline(Readable.from([bytes]), out)
      )

      if (opts.json) {
        console.log(JSON.stringify({ path: outputPath, type: opts.type, artifactId: artifact.id }))
      } else {
        console.log(outputPath)
      }
    })

  // slay tasks artifacts screenshot <artifactId>
  cmd
    .command('screenshot <artifactId>')
    .description('Screenshot an HTML artifact as the preview shows it on a device (PNG)')
    .option(
      '--output <path>',
      'Output file path, replaced if it exists (default: ./<name>.png, numbered "<name> (2).png" if taken)'
    )
    .option('--device <id>', 'Preview device (default: laptop, 1440×900); see the list below')
    .option('--screen <index|name>', "A foldable's screen (default: its first)")
    .option('--landscape', 'Rotate the device')
    .option('--width <px>', 'Viewport width in CSS px (overrides the device)', Number)
    .option('--height <px>', 'Viewport height in CSS px (overrides the device)', Number)
    .option('--scale <n>', "Pixel ratio (default: the device's)", Number)
    .option('--full-page', 'Capture the whole page, not just the viewport')
    .option('--theme <theme>', 'Force the color scheme: light or dark')
    .option('--wait <ms>', 'Extra time to let the page settle before the capture', Number)
    .option('--browser <path>', 'Chrome/Chromium/Edge executable to render with')
    .option(
      '--install-browser',
      'If no browser is found, download headless Chromium (~100 MB, once)'
    )
    .option('--json', 'Output as JSON')
    .addHelpText(
      'after',
      () => `
Devices: ${PREVIEW_DEVICES.map((d) => d.id).join(', ')}

Rendered on this machine by a local headless browser (as download --type pdf|png):
--browser <path>, else an installed Chrome, Chromium, Edge or Brave, else Chromium from
an earlier --install-browser. The page is the artifact as written, with its
<slay-artifact-controls> hidden. It is not served from the artifact's folder, so a
relative URL in it (an image next to the artifact) does not load.
`
    )
    .action(async (artifactId: string, opts) => {
      if (opts.theme !== undefined && opts.theme !== 'light' && opts.theme !== 'dark') {
        console.error(`Invalid theme "${opts.theme}". Valid themes: light, dark`)
        process.exit(1)
      }
      if (
        opts.wait !== undefined &&
        !(Number.isInteger(opts.wait) && opts.wait >= 0 && opts.wait <= 60_000)
      ) {
        console.error('--wait must be a whole number of ms from 0 to 60000.')
        process.exit(1)
      }
      const { data: artifact } = await apiGet<{ ok: true; data: ArtifactRow }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}`
      )
      const mode = getEffectiveRenderMode(artifact.title, artifact.render_mode as RenderMode | null)
      const { body } = await apiGetStream(
        `/api/artifacts/${encodeURIComponent(artifact.id)}/content`
      )
      const content = Buffer.from(await new Response(body).arrayBuffer()).toString('utf8')

      // Loaded on demand, like the export path: other commands pay nothing for it.
      const { screenshotArtifact } = await import('../../export/screenshot-artifact')
      const { exportBaseName } = await import('../../export/export-artifact')
      let bytes: Buffer
      try {
        bytes = await screenshotArtifact({
          content,
          mode,
          title: artifact.title,
          device: opts.device,
          screen: opts.screen,
          landscape: opts.landscape === true,
          width: opts.width,
          height: opts.height,
          scale: opts.scale,
          fullPage: opts.fullPage === true,
          theme: opts.theme ?? null,
          waitMs: opts.wait,
          browser: opts.browser,
          installBrowser: opts.installBrowser === true
        })
      } catch (err) {
        console.error((err as Error).message)
        process.exit(1)
      }

      const outputPath = await saveDownload(
        opts.output,
        safeFileName(`${exportBaseName(artifact.title)}.png`, `${artifact.id}.png`),
        (out) => pipeline(Readable.from([bytes]), out)
      )
      if (opts.json) {
        console.log(
          JSON.stringify({ path: outputPath, type: 'screenshot', artifactId: artifact.id })
        )
      } else {
        console.log(outputPath)
      }
    })

  // --- Versions subcommand ---
  const versions = new Command('versions').description('Manage artifact version history')

  versions
    .command('list <artifactId>')
    .description('List version history for an artifact (newest first)')
    .option('--limit <n>', 'Max rows', (v) => parseInt(v, 10), 50)
    .option('--offset <n>', 'Skip N rows', (v) => parseInt(v, 10), 0)
    .option('--json', 'Output as JSON')
    .action(async (artifactId: string, opts: { limit: number; offset: number; json?: boolean }) => {
      // GET /api/artifacts/:id/versions resolves the id prefix and returns the
      // rows newest-first, straight from the shared `listVersions` op — same
      // shape/order, so `--json` and the table below are unchanged.
      const { data: rows } = await apiGet<{ ok: true; data: ArtifactVersion[] }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}/versions?limit=${opts.limit}&offset=${opts.offset}`
      )
      if (opts.json) {
        console.log(JSON.stringify(rows, null, 2))
        return
      }
      if (rows.length === 0) {
        console.log('(no versions)')
        return
      }
      console.log(`VER  HASH       SIZE   NAME              AUTHOR            CREATED`)
      console.log(`---  ---------  -----  ----------------  ----------------  ----------------`)
      for (const v of rows) {
        const hash = v.content_hash.slice(0, 8)
        const name = (v.name ?? '').padEnd(16).slice(0, 16)
        const author = ((v.author_id ?? v.author_type ?? '') as string).padEnd(16).slice(0, 16)
        console.log(
          `v${String(v.version_num).padEnd(3)} ${hash}  ${String(v.size).padStart(5)}  ${name}  ${author}  ${v.created_at}`
        )
      }
    })

  versions
    .command('read <artifactId> <version>')
    .description('Print content of a specific version (int, hash prefix, name, -N, HEAD~N)')
    .action(async (artifactId: string, versionRef: string) => {
      // GET /api/artifacts/:id/versions/content?ref= resolves the ref through the
      // ONE shared resolver (int / hash prefix / name / -N / HEAD~N) and streams
      // the version's BLOB. Bytes reach stdout through a pipeline, never a string,
      // so a binary version is emitted byte-exact — the same guarantee `read` has.
      const { body } = await apiGetStream(
        `/api/artifacts/${encodeURIComponent(artifactId)}/versions/content?ref=${encodeURIComponent(versionRef)}`
      )
      if (!body) return
      await streamToStdout(body)
    })

  versions
    .command('diff <artifactId> <a> [b]')
    .description('Diff two versions (b defaults to latest). Colorized unless --no-color.')
    .option('--no-color', 'Plain output')
    .option('--json', 'Output as JSON')
    .action(
      async (
        artifactId: string,
        a: string,
        b: string | undefined,
        opts: { color: boolean; json?: boolean }
      ) => {
        // GET /api/artifacts/:id/versions/diff?a=[&b=] returns the structured
        // DiffResult from the shared `diffVersions` op (b omitted = latest).
        // RENDERING stays here: colors are gated on OUR stdout being a TTY, which
        // the hub cannot know.
        const query = new URLSearchParams({ a })
        if (b !== undefined) query.set('b', b)
        const { data: result } = await apiGet<{ ok: true; data: DiffResult }>(
          `/api/artifacts/${encodeURIComponent(artifactId)}/versions/diff?${query}`
        )
        if (opts.json) {
          console.log(JSON.stringify(result, null, 2))
          return
        }
        if (result.kind === 'binary') {
          console.log(`(binary)`)
          console.log(`  a: ${result.a.hash.slice(0, 8)}  ${result.a.size} bytes`)
          console.log(`  b: ${result.b.hash.slice(0, 8)}  ${result.b.size} bytes`)
          return
        }
        const useColor = opts.color !== false && process.stdout.isTTY
        const RED = useColor ? '\x1b[31m' : ''
        const GREEN = useColor ? '\x1b[32m' : ''
        const RESET = useColor ? '\x1b[0m' : ''
        for (const hunk of result.hunks) {
          for (const line of hunk.lines) {
            if (line.kind === 'add') process.stdout.write(`${GREEN}+${line.text}${RESET}\n`)
            else if (line.kind === 'del') process.stdout.write(`${RED}-${line.text}${RESET}\n`)
            else process.stdout.write(` ${line.text}\n`)
          }
        }
      }
    )

  versions
    .command('set-current <artifactId> <version>')
    .description(
      'Set the current (HEAD) version. Next UI save branches from here if the target is locked.'
    )
    .option('--json', 'Output as JSON')
    .action(async (artifactId: string, version: string, opts: { json?: boolean }) => {
      // POST /api/artifacts/:id/versions/current switches the pointer AND flushes
      // the selected version's bytes to the working copy (the store op does both,
      // in one txn) — so an editor re-reading the file still sees the right
      // content, which is why this command wrote the file itself before.
      const { data: v } = await apiPost<{ ok: true; data: ArtifactVersion }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}/versions/current`,
        { ref: version }
      )
      if (opts.json) {
        console.log(JSON.stringify(v, null, 2))
      } else {
        console.log(
          `Current: v${v.version_num}${v.name ? ` (${v.name})` : ''}  ${v.content_hash.slice(0, 8)}`
        )
      }
    })

  versions
    .command('current <artifactId>')
    .description('Print the current (HEAD) version')
    .option('--json', 'Output as JSON')
    .action(async (artifactId: string, opts: { json?: boolean }) => {
      // GET /api/artifacts/:id/versions/current 404s with the exact wording this
      // command printed for a version-less artifact ("No versions for this
      // artifact"), and api.ts prints that + exits 1 — same behavior, no branch.
      const { data: v } = await apiGet<{ ok: true; data: ArtifactVersion }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}/versions/current`
      )
      if (opts.json) {
        console.log(JSON.stringify(v, null, 2))
      } else {
        console.log(
          `v${v.version_num}${v.name ? ` (${v.name})` : ''}  ${v.content_hash.slice(0, 8)}`
        )
      }
    })

  versions
    .command('create <artifactId>')
    .description('Create a version from the current working copy (honors unchanged content)')
    .option('--name <name>', 'Optional name for the version')
    .option('--json', 'Output as JSON')
    .action(async (artifactId: string, opts: { name?: string; json?: boolean }) => {
      // POST /api/artifacts/:id/versions reads the WORKING COPY on the host that
      // owns it and versions it with honorUnchanged — so an unchanged file still
      // gets a row, as this command always did. The author rides the body because
      // `cliAuthor()` reads OUR env, which the hub cannot see.
      const { data: v } = await apiPost<{ ok: true; data: ArtifactVersion }>(
        `/api/artifacts/${encodeURIComponent(artifactId)}/versions`,
        { name: opts.name ?? null, ...authorBody() }
      )
      if (opts.json) {
        console.log(JSON.stringify(v, null, 2))
      } else {
        console.log(`Created: v${v.version_num}${v.name ? ` (${v.name})` : ''}`)
      }
    })

  versions
    .command('rename <artifactId> <version> [newName]')
    .description('Set, change, or clear (omit newName) the name of a version')
    .option('--clear', 'Clear the name')
    .option('--json', 'Output as JSON')
    .action(
      async (
        artifactId: string,
        versionRef: string,
        newName: string | undefined,
        opts: { clear?: boolean; json?: boolean }
      ) => {
        // PATCH /api/artifacts/:id/versions with { ref, name }. The ref is in the
        // BODY, not the path: it can be `HEAD~2` or a name, neither of which
        // survives a path segment cleanly. `null` clears, which is what both an
        // omitted newName and --clear mean.
        const target = opts.clear ? null : (newName ?? null)
        const { data: v } = await apiPatch<{ ok: true; data: ArtifactVersion }>(
          `/api/artifacts/${encodeURIComponent(artifactId)}/versions`,
          { ref: versionRef, name: target }
        )
        if (opts.json) {
          console.log(JSON.stringify(v, null, 2))
        } else {
          console.log(`Renamed v${v.version_num}: ${target ?? '(no name)'}`)
        }
      }
    )

  versions
    .command('prune <artifactId>')
    .description('Remove old versions. Named and current versions protected by default.')
    .option('--keep-last <n>', 'Keep the N most recent versions', (v) => parseInt(v, 10), 0)
    .option('--no-keep-named', 'Also delete named versions')
    .option('--no-keep-current', 'Allow deleting the current (HEAD) version')
    .option('--dry-run', 'Show what would be deleted without modifying')
    .option('--json', 'Output as JSON')
    .action(
      async (
        artifactId: string,
        opts: {
          keepLast: number
          keepNamed: boolean
          keepCurrent: boolean
          dryRun?: boolean
          json?: boolean
        }
      ) => {
        // POST /api/artifacts/:id/versions/prune runs the shared `pruneVersions`
        // op, which also GCs blobs no version references any more — that deletion
        // has to happen where the blob store lives.
        const { data: report } = await apiPost<{ ok: true; data: PruneReport }>(
          `/api/artifacts/${encodeURIComponent(artifactId)}/versions/prune`,
          {
            keepLast: opts.keepLast,
            keepNamed: opts.keepNamed,
            keepCurrent: opts.keepCurrent,
            dryRun: opts.dryRun ?? false
          }
        )
        if (opts.json) {
          console.log(JSON.stringify(report, null, 2))
        } else {
          const verb = opts.dryRun ? 'would delete' : 'deleted'
          console.log(
            `${verb} ${report.deletedVersions} versions, ${report.deletedBlobs} blobs (kept ${report.keptNamed} named)`
          )
        }
      }
    )

  cmd.addCommand(versions)

  return cmd
}

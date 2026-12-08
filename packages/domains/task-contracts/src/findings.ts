import { z } from 'zod'

/**
 * Task findings: git and URL work an agent did OUTSIDE SlayZone's own flow, found so the
 * user can link it to the task with one click (or let the agent decide). The task shows
 * them as a yellow badge after its title ("PR · 8 links found") that opens a card above
 * its panels.
 *
 * - `pr`: a pull request the agent opened (`gh pr create`) or that exists for the task's
 *   branch, while the task links none. Action: link it (`tasks.pr_url`).
 * - `branch_switch`: the agent switched a SHARED project folder (a task without its own
 *   worktree) to another branch. Actions: move the work to a task worktree, or switch
 *   the folder back.
 * - `worktree`: the agent made a git worktree no task links. Action: use it as the
 *   task's worktree.
 * - `url`: a URL the agent printed: a local/preview server (open it in the task's
 *   browser), an issue (link it: `tasks.issue_url`), a PR (link it: `tasks.pr_url`), or
 *   anything else (open it; shown collapsed, never linked).
 *
 * One row per (task, kind, key): a finding found again is the same finding, so a
 * dismissed one stays dismissed. Findings are found on the computer that holds the
 * checkout (it alone sees the agent's commands and the git state); only the finding
 * itself crosses to the hub, never the command or its output.
 */
export const FINDING_KINDS = ['pr', 'branch_switch', 'worktree', 'url'] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

/**
 * - `open`: shown, waiting for the user.
 * - `delegated`: handed to the task's agent ("Let agent decide"); shown as deciding.
 * - `resolved`: linked (by the user, the agent, or because the task already has it).
 * - `dismissed`: ✕ — never suggested again.
 */
export const FINDING_STATES = ['open', 'delegated', 'resolved', 'dismissed'] as const
export type FindingState = (typeof FINDING_STATES)[number]

/**
 * The hub setting naming the kinds turned off (Settings → Tasks → Detected work), comma
 * separated; unset = all on. An off kind is neither stored nor shown.
 */
export const FINDINGS_OFF_SETTING = 'task_findings_off'

export function parseFindingKindsOff(value: string | null | undefined): FindingKind[] {
  if (!value) return []
  return FINDING_KINDS.filter((k) => value.split(',').some((v) => v.trim() === k))
}

export function serializeFindingKindsOff(kinds: readonly FindingKind[]): string {
  return FINDING_KINDS.filter((k) => kinds.includes(k)).join(',')
}

/** Where a finding came from. */
export const FINDING_SOURCES = ['hook', 'chat', 'branch', 'git', 'output'] as const
export type FindingSource = (typeof FINDING_SOURCES)[number]

export const URL_CATEGORIES = ['local', 'issue', 'pr', 'other'] as const
export type UrlCategory = (typeof URL_CATEGORIES)[number]

const text = (max: number) => z.string().trim().min(1).max(max)
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .regex(/^https?:\/\/\S+$/, 'must be an http(s) URL')

export const prFindingPayload = z.object({
  url: httpUrl,
  number: z.number().int().positive(),
  /** `owner/name`. */
  repo: text(200),
  title: text(500).optional(),
  branch: text(300).optional()
})
export const branchSwitchFindingPayload = z.object({
  branch: text(300),
  /** The branch the shared folder was on (the project's base). */
  from: text(300).optional(),
  /** The shared folder, as a path on the computer that holds it. */
  folder: text(2000).optional()
})
export const worktreeFindingPayload = z.object({
  path: text(2000),
  branch: text(300).optional(),
  /** The branch the repo's main checkout is on: the worktree's parent when linked. */
  parent: text(300).optional()
})
export const urlFindingPayload = z.object({
  url: httpUrl,
  category: z.enum(URL_CATEGORIES),
  title: text(500).optional()
})

/** A finding as a computer (or the app) reports it; the hub stores it once per key. */
export const findingInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pr'), source: z.enum(FINDING_SOURCES), payload: prFindingPayload }),
  z.object({
    kind: z.literal('branch_switch'),
    source: z.enum(FINDING_SOURCES),
    payload: branchSwitchFindingPayload
  }),
  z.object({
    kind: z.literal('worktree'),
    source: z.enum(FINDING_SOURCES),
    payload: worktreeFindingPayload
  }),
  z.object({ kind: z.literal('url'), source: z.enum(FINDING_SOURCES), payload: urlFindingPayload })
])
export type FindingInput = z.infer<typeof findingInput>
export type PrFindingPayload = z.infer<typeof prFindingPayload>
export type BranchSwitchFindingPayload = z.infer<typeof branchSwitchFindingPayload>
export type WorktreeFindingPayload = z.infer<typeof worktreeFindingPayload>
export type UrlFindingPayload = z.infer<typeof urlFindingPayload>

/** What makes two findings the same one: the PR's URL, the branch, the path, the URL. */
export function findingKey(input: FindingInput): string {
  switch (input.kind) {
    case 'pr':
      return input.payload.url
    case 'branch_switch':
      return input.payload.branch
    case 'worktree':
      return input.payload.path
    case 'url':
      return input.payload.url
  }
}

interface FindingBase {
  id: string
  taskId: string
  key: string
  source: FindingSource
  state: FindingState
  createdAt: string
  updatedAt: string
}
export type TaskFinding = FindingBase &
  (
    | { kind: 'pr'; payload: PrFindingPayload }
    | { kind: 'branch_switch'; payload: BranchSwitchFindingPayload }
    | { kind: 'worktree'; payload: WorktreeFindingPayload }
    | { kind: 'url'; payload: UrlFindingPayload }
  )

/** Shown in the card: waiting for the user, or for the agent they handed it to. */
export const isPendingFinding = (f: Pick<TaskFinding, 'state'>): boolean =>
  f.state === 'open' || f.state === 'delegated'

/**
 * What the badge and the card header say was found: "PR · 8 links", "branch switch ·
 * worktree". Counts only pending findings; empty when there are none.
 */
export function findingsSummary(findings: readonly Pick<TaskFinding, 'kind' | 'state'>[]): string {
  const pending = findings.filter(isPendingFinding)
  const n = (k: FindingKind) => pending.filter((f) => f.kind === k).length
  const parts: string[] = []
  const prs = n('pr')
  if (prs) parts.push(prs > 1 ? `${prs} PRs` : 'PR')
  const switches = n('branch_switch')
  if (switches) parts.push(switches > 1 ? `${switches} branch switches` : 'branch switch')
  const worktrees = n('worktree')
  if (worktrees) parts.push(worktrees > 1 ? `${worktrees} worktrees` : 'worktree')
  const links = n('url')
  if (links) parts.push(links > 1 ? `${links} links` : 'link')
  return parts.join(' · ')
}

/** `https://github.com/o/r/pull/12` → `{ repo: 'o/r', number: 12 }`; null for anything else. */
export function parseGithubPrUrl(
  url: string
): { repo: string; number: number; url: string } | null {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#]\S*)?$/.exec(url.trim())
  if (!m) return null
  const number = Number(m[2])
  return { repo: m[1], number, url: `https://github.com/${m[1]}/pull/${number}` }
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w.-]+\.localhost)$/i
/** Pull/merge requests on the common forges. */
const PR_PATH = [
  /^\/[\w.-]+\/[\w.-]+\/pull\/\d+(?:\/|$)/, // GitHub
  /\/-\/merge_requests\/\d+(?:\/|$)/, // GitLab
  /^\/[\w.-]+\/[\w.-]+\/pull-requests\/\d+(?:\/|$)/ // Bitbucket
]
/** Issues on the common trackers. */
const ISSUE_PATH = [
  /^\/[\w.-]+\/[\w.-]+\/issues\/\d+(?:\/|$)/, // GitHub, Bitbucket
  /\/-\/issues\/\d+(?:\/|$)/, // GitLab
  /^\/[\w.-]+\/issue\/[A-Z][A-Z0-9]*-\d+(?:\/|$)/i, // Linear
  /^\/browse\/[A-Z][A-Z0-9]*-\d+(?:\/|$)/i // Jira
]

/**
 * What kind of link a URL is: a local server (`localhost`, `127.0.0.1`, `*.localhost`),
 * a pull/merge request, an issue (GitHub, GitLab, Bitbucket, Linear, Jira), or other.
 */
export function classifyUrl(url: string): UrlCategory {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'other'
  }
  if (LOCAL_HOST.test(u.hostname)) return 'local'
  if (PR_PATH.some((re) => re.test(u.pathname))) return 'pr'
  if (ISSUE_PATH.some((re) => re.test(u.pathname))) return 'issue'
  return 'other'
}

/**
 * The http(s) URLs in a text, in order, each once: trailing punctuation and an unmatched
 * closing bracket are not part of it (`see https://x.dev/a).`), `0.0.0.0` reads as
 * `localhost`, and a bare trailing `/` is dropped so `x.dev` and `x.dev/` are one URL.
 * Anything with a placeholder (`<port>`, `{id}`, `…`) or no real host is skipped.
 */
export function extractUrls(text: string, max = 50): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"'`\\\][{}|^]+/g)) {
    // Cut short by a placeholder (`http://localhost:<port>`, `https://{host}/x`).
    if (/^[<{[]/.test(text.slice(m.index + m[0].length))) continue
    let url = m[0].replace(/[.,;:!?*_~]+$/, '')
    // An unmatched `)` closes the prose around the URL, not the URL.
    while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0))
      url = url.slice(0, -1).replace(/[.,;:!?*_~]+$/, '')
    if (url.includes('…') || url.includes('...')) continue
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      continue
    }
    if (!parsed.hostname.includes('.') && !LOCAL_HOST.test(parsed.hostname)) continue
    url = url.replace(/^(https?:\/\/)0\.0\.0\.0(?=[:/]|$)/i, '$1localhost')
    if (/^https?:\/\/[^/]+\/$/.test(url)) url = url.slice(0, -1)
    if (url.length > 2000 || seen.has(url)) continue
    seen.add(url)
    out.push(url)
    if (out.length >= max) break
  }
  return out
}

/** One line per finding, as the agent's prompt lists it (with the id it acts on). */
function findingLine(f: TaskFinding): string {
  switch (f.kind) {
    case 'pr':
      return `- [${f.id}] PR #${f.payload.number} (${f.payload.repo})${f.payload.title ? ` "${f.payload.title}"` : ''}: ${f.payload.url} → link: the task's PR`
    case 'branch_switch':
      return `- [${f.id}] The shared project folder${f.payload.folder ? ` ${f.payload.folder}` : ''} was switched to branch ${f.payload.branch}${f.payload.from ? ` (from ${f.payload.from})` : ''} → link: the branch moves to a worktree of this task and the folder goes back${f.payload.from ? ` to ${f.payload.from}` : ''}; add --file <path> for each uncommitted file of yours that goes along`
    case 'worktree':
      return `- [${f.id}] Worktree ${f.payload.path}${f.payload.branch ? ` (branch ${f.payload.branch})` : ''}, linked to no task → link: the task's worktree`
    case 'url':
      switch (f.payload.category) {
        case 'issue':
          return `- [${f.id}] Issue ${f.payload.url} → link: the issue this task works on`
        case 'pr':
          return `- [${f.id}] PR ${f.payload.url} → link: the task's PR`
        case 'local':
          return `- [${f.id}] Local server ${f.payload.url} → nothing to link; dismiss it once it is of no further use`
        default:
          return `- [${f.id}] Link ${f.payload.url} → nothing to link; dismiss it`
      }
  }
}

/**
 * "Let agent decide": the message the task's agent gets. It lists what was found, says
 * how to link each kind, and asks it to dismiss the rest and report once.
 */
export function findingsAgentPrompt(findings: readonly TaskFinding[]): string {
  return [
    'SlayZone found work you did outside SlayZone that is not linked to this task:',
    ...findings.map(findingLine),
    '',
    'For each one that belongs to this task: `slay tasks findings link <id>` (what linking does is after →). Otherwise: `slay tasks findings dismiss <id>`. Then end with one `slay report`.'
  ].join('\n')
}

/**
 * References to things inside SlayZone, as people and agents write them in text.
 *
 * Every kind has one written form, `<kind>:<id>` (`task:1a2b3c4d`), and one link form,
 * `slayzone://<kind>/<id>` (what a host puts in an href). Ids are whole ids or the short
 * prefix `slay` prints (at least 6 hex digits). Besides those:
 * - a bare full task id (a UUID) is a task;
 * - `artifact:<id>` is also an href (the link form agents were first taught);
 * - a GitHub pull request or commit URL is a `pr` / `commit` with its repo.
 *
 * A match is only a candidate: a host shows a chip when it names something it knows and
 * leaves the text as written otherwise. Boundaries keep lookalikes out: a word or path
 * running into a reference (`subtask:…`, `x/task:…`, `abc-<uuid>`, `/<uuid>/`) is not one.
 */

export const REF_KINDS = [
  'task',
  'artifact',
  'project',
  'process',
  'tag',
  'view',
  'automation',
  'panel',
  'pr',
  'commit'
] as const

export type RefKind = (typeof REF_KINDS)[number]

/** What a reference names. */
export interface RefTarget {
  kind: RefKind
  /** The id or id prefix, lowercased (a PR's number, a commit's sha). */
  ref: string
  /** `owner/name` of the GitHub repo a PR or commit URL names. */
  repo?: string
}

/** One reference found in prose. */
export interface RefMatch extends RefTarget {
  start: number
  end: number
  /** The text as written. */
  text: string
  form: 'prefixed' | 'scheme' | 'uuid' | 'url'
}

const HEX_ID = '[0-9a-fA-F][0-9a-fA-F-]{5,35}'
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const SHA = '[0-9a-fA-F]{7,40}'

/** The id each kind takes (written form; the link form may percent-encode it). */
const ID_PATTERN: Record<RefKind, string> = {
  task: HEX_ID,
  artifact: HEX_ID,
  project: HEX_ID,
  process: HEX_ID,
  tag: HEX_ID,
  automation: HEX_ID,
  view: `(?:view-)?${HEX_ID}`,
  panel: '[a-zA-Z][\\w-]*(?::[\\w-]+)?',
  pr: '[0-9]{1,7}',
  commit: SHA
}

/** Hex ids need 6 digits besides dashes (so a trailing dash can't make a 5-digit one). */
const HEX_KINDS: ReadonlySet<RefKind> = new Set([
  'task',
  'artifact',
  'project',
  'process',
  'tag',
  'automation',
  'view'
])

const ID_RE: Record<RefKind, RegExp> = Object.fromEntries(
  REF_KINDS.map((k) => [k, new RegExp(`^${ID_PATTERN[k]}$`)])
) as Record<RefKind, RegExp>

function isRefKind(kind: string): kind is RefKind {
  return (REF_KINDS as readonly string[]).includes(kind)
}

/** The normalized id, or null when `raw` is not one of `kind`'s. */
function normalizeId(kind: RefKind, raw: string): string | null {
  if (!ID_RE[kind].test(raw)) return null
  let id = raw.toLowerCase()
  if (HEX_KINDS.has(kind)) {
    id = id.replace(/-+$/, '')
    if (id.replace(/^view-/, '').replace(/-/g, '').length < 6) return null
  }
  return id
}

interface Pattern {
  form: RefMatch['form']
  re: RegExp
  read: (m: RegExpMatchArray) => RefTarget | null
}

const KIND_ALT = REF_KINDS.join('|')
const GH = 'https?://github\\.com/(?<owner>[\\w.-]+)/(?<name>[\\w.-]+)'

const PATTERNS: Pattern[] = [
  // `kind:<id>`: one alternative per kind, each with its own id grammar.
  ...REF_KINDS.map(
    (kind): Pattern => ({
      form: 'prefixed',
      re: new RegExp(
        `(?<![\\w/.:-])${kind}:(?<id>${ID_PATTERN[kind]})(?![\\w${kind === 'panel' ? ':' : ''}-])`,
        'g'
      ),
      read: (m) => {
        const ref = normalizeId(kind, m.groups?.id ?? '')
        return ref ? { kind, ref } : null
      }
    })
  ),
  {
    form: 'scheme',
    re: new RegExp(
      `(?<![\\w/.-])slayzone://(?<kind>${KIND_ALT})/(?<id>[\\w%:-]+)/?(?![\\w-])`,
      'g'
    ),
    read: (m) => targetOfLink(m.groups?.kind ?? '', m.groups?.id ?? '')
  },
  {
    form: 'uuid',
    re: new RegExp(`(?<![\\w/.:-])(?<id>${UUID})(?![\\w/-])`, 'g'),
    read: (m) => ({ kind: 'task', ref: (m.groups?.id ?? '').toLowerCase() })
  },
  {
    form: 'url',
    re: new RegExp(
      `(?<![\\w/.:-])${GH}/(?:pull/(?<pr>[0-9]+)(?:/commits/(?<prsha>${SHA}))?|commit/(?<sha>${SHA}))/?(?![\\w/#?.-])`,
      'g'
    ),
    read: (m) => {
      const g = m.groups ?? {}
      const repo = `${g.owner}/${g.name}`
      const sha = g.prsha ?? g.sha
      if (sha) return { kind: 'commit', ref: sha.toLowerCase(), repo }
      return g.pr ? { kind: 'pr', ref: g.pr, repo } : null
    }
  }
]

function decode(raw: string): string | null {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

function targetOfLink(kind: string, rawId: string): RefTarget | null {
  if (!isRefKind(kind)) return null
  const id = decode(rawId)
  const ref = id == null ? null : normalizeId(kind, id)
  return ref ? { kind, ref } : null
}

/** The references in a piece of prose (no code awareness: see `splitRefs`). */
export function findRefs(text: string): RefMatch[] {
  if (!text) return []
  const found: RefMatch[] = []
  for (const p of PATTERNS) {
    for (const m of text.matchAll(p.re)) {
      const target = p.read(m)
      if (!target) continue
      found.push({
        ...target,
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        form: p.form
      })
    }
  }
  // Left to right; where two overlap the earlier (then longer) one wins.
  found.sort((a, b) => a.start - b.start || b.end - a.end)
  const out: RefMatch[] = []
  for (const m of found) {
    const last = out[out.length - 1]
    if (!last || m.start >= last.end) out.push(m)
  }
  return out
}

const GH_HREF = new RegExp(
  `^${GH}/(?:pull/(?<pr>[0-9]+)(?:/commits/(?<prsha>${SHA}))?|commit/(?<sha>${SHA}))/?$`
)

/** What an href names; null for any href that is not a reference. */
export function refOfHref(href: string | null | undefined): RefTarget | null {
  if (!href) return null
  const app = /^slayzone:\/\/([a-z]+)\/([^/?#]+)\/?$/i.exec(href)
  if (app) return targetOfLink(app[1].toLowerCase(), app[2])
  const artifact = /^artifact:(.+)$/i.exec(href)
  if (artifact) return targetOfLink('artifact', artifact[1].trim())
  const gh = GH_HREF.exec(href)
  if (gh?.groups) {
    const g = gh.groups
    const repo = `${g.owner}/${g.name}`
    const sha = g.prsha ?? g.sha
    if (sha) return { kind: 'commit', ref: sha.toLowerCase(), repo }
    return { kind: 'pr', ref: g.pr, repo }
  }
  return null
}

/** The href for a reference: its GitHub URL when it has a repo, else `slayzone://<kind>/<id>`. */
export function refHref(target: RefTarget): string {
  if (target.repo && target.kind === 'pr')
    return `https://github.com/${target.repo}/pull/${target.ref}`
  if (target.repo && target.kind === 'commit')
    return `https://github.com/${target.repo}/commit/${target.ref}`
  return `slayzone://${target.kind}/${encodeURIComponent(target.ref)}`
}

/** The written form agents and people type (`task:1a2b3c4d`). */
export function refText(target: RefTarget): string {
  return target.repo ? refHref(target) : `${target.kind}:${target.ref}`
}

/** Exact id, else the one id the prefix picks out; null when unknown or ambiguous. */
export function resolveIdRef(ref: string, ids: Iterable<string>): string | null {
  if (!ref) return null
  let match: string | null = null
  let ambiguous = false
  for (const id of ids) {
    if (id === ref) return id
    if (id.startsWith(ref)) {
      ambiguous = match !== null
      match ??= id
    }
  }
  return ambiguous ? null : match
}

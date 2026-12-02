/**
 * Task references in chat text (docs/plans/spaces-and-views.md, phase 4): a chat
 * shows each one as a chip with the task's title and state, and a click opens it.
 *
 * What counts as a reference (tasks have no numbers, so `#123` is never one):
 * - `slayzone://task/<id or prefix>`: a task link (what "Copy task link" copies), bare
 *   or as a markdown link `[label](slayzone://task/<id>)`;
 * - `task:<id or prefix>` with at least 6 hex digits: what agents are taught to write
 *   (`task:1a2b3c4d`, the 8-character id `slay` prints, or the whole id);
 * - a bare full task id (a UUID).
 * A match is only a candidate: the renderer shows a chip when it names a known task
 * (a UUID must be a task's exact id, a prefix must pick out one task) and leaves the
 * text as it was otherwise. Code (fenced, indented and inline), links, link
 * definitions, images and raw HTML are never touched.
 */

/** One reference found in prose. `ref` is the id or id prefix it names. */
export interface TaskRefMatch {
  start: number
  end: number
  /** The text as written. */
  text: string
  ref: string
  kind: 'link' | 'prefixed' | 'uuid'
}

const HEX_ID = '[0-9a-fA-F][0-9a-fA-F-]{5,35}'
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'

/**
 * Left to right, one alternative per form. Boundaries keep lookalikes out: a word or
 * path running into the reference (`subtask:…`, `x/task:…`, `abc-<uuid>`, `/<uuid>/`)
 * is not one.
 */
const REF = new RegExp(
  [
    `(?<![\\w/.-])slayzone://task/(?<link>${HEX_ID})/?(?![\\w-])`,
    `(?<![\\w/.:-])task:(?<prefixed>${HEX_ID})(?![\\w-])`,
    `(?<![\\w/.:-])(?<uuid>${UUID})(?![\\w/-])`
  ].join('|'),
  'g'
)

/** The references in a piece of prose (no code awareness: see `splitTaskRefs`). */
export function findTaskRefs(text: string): TaskRefMatch[] {
  if (!text) return []
  const out: TaskRefMatch[] = []
  for (const m of text.matchAll(REF)) {
    const g = m.groups ?? {}
    const kind: TaskRefMatch['kind'] = g.link ? 'link' : g.prefixed ? 'prefixed' : 'uuid'
    const ref = (g.link ?? g.prefixed ?? g.uuid ?? '').toLowerCase().replace(/-+$/, '')
    if (ref.replace(/-/g, '').length < 6) continue
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0], ref, kind })
  }
  return out
}

/** The id (or prefix) a `slayzone://task/<ref>` href names; null for any other href. */
export function taskRefOfHref(href: string | null | undefined): string | null {
  if (!href) return null
  const m = /^slayzone:\/\/task\/([^/?#]+)\/?$/i.exec(href)
  return m ? m[1].toLowerCase() : null
}

/** Plain text cut into prose and references; code stays prose. */
export type TaskRefSegment = string | TaskRefMatch

const FENCE = /^ {0,3}(`{3,}|~{3,})/

function splitProse(prose: string, out: TaskRefSegment[]): void {
  // Odd indices of the split are inline code spans: kept verbatim.
  prose.split(/(`+[^`]*?`+)/).forEach((part, i) => {
    if (i % 2 === 1 || !part) {
      if (part) out.push(part)
      return
    }
    let at = 0
    for (const m of findTaskRefs(part)) {
      if (m.start > at) out.push(part.slice(at, m.start))
      out.push(m)
      at = m.end
    }
    if (at < part.length) out.push(part.slice(at))
  })
}

/**
 * A plain-text message (a user's prompt) as prose and references. Fenced code blocks
 * and inline code spans are left whole. Joining every segment's text gives `text` back.
 */
export function splitTaskRefs(text: string): TaskRefSegment[] {
  const out: TaskRefSegment[] = []
  let prose = ''
  let code = ''
  let fence: string | null = null
  // Each line keeps its own line break, so the pieces join back to `text`.
  for (const line of text.split(/(?<=\n)/)) {
    const marker = FENCE.exec(line)?.[1]
    if (fence) {
      code += line
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        out.push(code)
        code = ''
        fence = null
      }
    } else if (marker) {
      if (prose) splitProse(prose, out)
      prose = ''
      fence = marker
      code = line
    } else {
      prose += line
    }
  }
  if (prose) splitProse(prose, out)
  if (code) out.push(code)
  return mergeText(out)
}

/** Adjacent prose pieces joined (code pieces are prose too). */
function mergeText(segments: TaskRefSegment[]): TaskRefSegment[] {
  const out: TaskRefSegment[] = []
  for (const s of segments) {
    const last = out[out.length - 1]
    if (typeof s === 'string' && typeof last === 'string') out[out.length - 1] = last + s
    else out.push(s)
  }
  return out
}

// ── Markdown (remark) ────────────────────────────────────────────────────────

/** The mdast this plugin reads and writes (only what it needs). */
interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
  data?: { hProperties?: Record<string, unknown> }
}

/** Never looked into: code, links (their text and url), definitions, images, raw HTML. */
const OPAQUE = new Set([
  'code',
  'inlineCode',
  'link',
  'linkReference',
  'definition',
  'image',
  'imageReference',
  'html'
])

/** A reference as the link a markdown renderer shows as a chip (`data-task-ref`). */
function refNode(m: TaskRefMatch): MdNode {
  return {
    type: 'link',
    url: `slayzone://task/${m.ref}`,
    children: [{ type: 'text', value: m.text }],
    data: { hProperties: { dataTaskRef: m.ref, dataTaskRefBare: 'true' } }
  }
}

/** Inline raw HTML that opens (or closes) a link or code: text inside stays text. */
const RAW_OPEN = /^<(a|code|pre|kbd|samp)(\s[^>]*)?>$/i
const RAW_CLOSE = /^<\/(a|code|pre|kbd|samp)\s*>$/i

function rewrite(node: MdNode): void {
  const children = node.children
  if (!children) return
  const next: MdNode[] = []
  let changed = false
  let rawDepth = 0
  for (const child of children) {
    if (child.type === 'html') {
      const v = (child.value ?? '').trim()
      if (RAW_OPEN.test(v)) rawDepth++
      else if (RAW_CLOSE.test(v)) rawDepth = Math.max(0, rawDepth - 1)
    }
    if (child.type === 'text' && child.value && rawDepth === 0) {
      const refs = findTaskRefs(child.value)
      if (refs.length === 0) {
        next.push(child)
        continue
      }
      changed = true
      let at = 0
      for (const m of refs) {
        if (m.start > at) next.push({ type: 'text', value: child.value.slice(at, m.start) })
        next.push(refNode(m))
        at = m.end
      }
      if (at < child.value.length) next.push({ type: 'text', value: child.value.slice(at) })
      continue
    }
    if (rawDepth === 0 && !OPAQUE.has(child.type)) rewrite(child)
    next.push(child)
  }
  if (changed) node.children = next
}

/**
 * remark plugin: references in a message's prose become `slayzone://task/<ref>` links
 * marked `data-task-ref` (and `data-task-ref-bare`: written as plain text). Run after
 * remark-gfm, so autolinked URLs are links already and stay untouched.
 */
export function remarkTaskRefs(): (tree: MdNode) => void {
  return (tree) => rewrite(tree)
}

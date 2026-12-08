import { findRefs, refHref, type RefMatch } from './grammar'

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

/** A reference as the link a markdown renderer shows as a chip (`data-ref-*`). */
function refNode(m: RefMatch): MdNode {
  return {
    type: 'link',
    url: refHref(m),
    children: [{ type: 'text', value: m.text }],
    data: {
      hProperties: {
        dataRefKind: m.kind,
        dataRef: m.ref,
        ...(m.repo ? { dataRefRepo: m.repo } : {}),
        dataRefBare: 'true'
      }
    }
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
      const refs = findRefs(child.value)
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
 * remark plugin: references in prose become links marked `data-ref-kind` / `data-ref`
 * (and `data-ref-bare`: written as plain text), which a renderer shows as chips. Run after
 * remark-gfm, so autolinked URLs are links already and stay untouched (the renderer reads
 * a reference from their href).
 */
export function remarkRefs(): (tree: MdNode) => void {
  return (tree) => rewrite(tree)
}

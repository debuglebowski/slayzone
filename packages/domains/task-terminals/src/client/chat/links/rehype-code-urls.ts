import { URL_REGEX } from '@slayzone/terminal-contracts'

/** The hast this plugin reads and writes (only what it needs). */
export interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

const URL_G = new RegExp(URL_REGEX.source, 'g')
const URL_ONLY = new RegExp(`^${URL_REGEX.source}$`)

const textOf = (node: HastNode): string =>
  node.type === 'text' ? (node.value ?? '') : (node.children ?? []).map(textOf).join('')

/** `code`'s text with each URL in it linked in place (`data-code-url`); null when it has none. */
function linkUrlsIn(code: HastNode): HastNode[] | null {
  if (!code.children?.every((c) => c.type === 'text')) return null
  const value = textOf(code)
  const out: HastNode[] = []
  let cursor = 0
  for (const m of value.matchAll(URL_G)) {
    const start = m.index ?? 0
    if (start > cursor) out.push({ type: 'text', value: value.slice(cursor, start) })
    out.push({
      type: 'element',
      tagName: 'a',
      properties: { href: m[0], dataCodeUrl: 'true' },
      children: [{ type: 'text', value: m[0] }]
    })
    cursor = start + m[0].length
  }
  if (out.length === 0) return null
  if (cursor < value.length) out.push({ type: 'text', value: value.slice(cursor) })
  return out
}

function visit(parent: HastNode): void {
  const children = parent.children
  if (!children) return
  for (let i = 0; i < children.length; i++) {
    const node = children[i]
    if (node.type !== 'element') continue
    // A code block keeps its text verbatim; a link's label is already a link.
    if (node.tagName === 'pre' || node.tagName === 'a') continue
    if (node.tagName !== 'code') {
      visit(node)
      continue
    }
    const value = textOf(node).trim()
    if (URL_ONLY.test(value)) {
      // Written as nothing but a URL: the agent meant a link, so it renders as one (a chip).
      children[i] = {
        type: 'element',
        tagName: 'a',
        properties: { href: value, dataBare: 'true' },
        children: [{ type: 'text', value }]
      }
      continue
    }
    const linked = linkUrlsIn(node)
    if (linked) node.children = linked
  }
}

/**
 * Rehype plugin for chat messages: an inline code span holding only a URL becomes a link;
 * URLs inside longer inline code stay code, each linked in place. Code blocks are untouched.
 */
export function rehypeChatCodeUrls() {
  return (tree: HastNode): void => visit(tree)
}

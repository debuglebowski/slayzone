import type { Element, ElementContent, Root } from 'hast'

// Markdown already handles "- " but not the non-breaking spaces common in email.
const MARKER = /^(?:[•◦▪‣·–][ \t\u00a0\u202f]+|-[\u00a0\u202f]+)/m
const NEWLINE = /\r\n?|\n/

interface Line {
  nodes: ElementContent[]
  marker?: string
}

/** Split direct text only. Keep links, emphasis and inline code as the original nodes. */
function paragraphLines(p: Element, source: string): Line[] {
  let line: Line = { nodes: [] }
  const lines = [line]
  for (const child of p.children) {
    if (child.type !== 'text') {
      line.nodes.push(child)
      continue
    }
    // Markdown strips indentation after a soft break. Recover it from the source
    // so a wrapped item stays together, without swallowing the email's closing.
    const start = child.position?.start?.offset
    const end = child.position?.end?.offset
    const raw = start != null && end != null ? source.slice(start, end).split(NEWLINE) : []
    for (const [i, value] of child.value.split(NEWLINE).entries()) {
      if (i) {
        const unquoted = raw[i]?.replace(/^(?: {0,3}> ?)+/, '') ?? ''
        if (line.marker && !MARKER.test(value) && /^[ \t]/.test(unquoted)) {
          line.nodes.push({ type: 'text', value: '\n' })
        } else {
          line = { nodes: [] }
          lines.push(line)
        }
      }
      if (!value) continue
      if (!line.nodes.length) line.marker = MARKER.exec(value)?.[0]
      line.nodes.push({ type: 'text', value })
    }
  }
  return lines
}

function listItem({ nodes, marker }: Line): Element {
  const children = nodes.slice()
  const first = children[0]
  if (first.type === 'text' && marker) {
    const value = first.value.slice(marker.length)
    if (value) children[0] = { type: 'text', value }
    else children.shift()
  }
  // Hard breaks produce both a br and a newline. The li already ends the line.
  const last = children.at(-1)
  if (last?.type === 'element' && last.tagName === 'br') children.pop()
  return { type: 'element', tagName: 'li', properties: {}, children }
}

function splitParagraph(p: Element, source: string): Element | Element[] {
  if (!p.children.some((c) => c.type === 'text' && MARKER.test(c.value))) return p
  const lines = paragraphLines(p, source)
  // Require adjacent matching markers so a signature such as "– Sara" stays prose.
  const blocks: Element[] = []
  let block: Element | undefined
  for (const [i, line] of lines.entries()) {
    const mark = line.marker?.[0]
    if (mark && (mark === lines[i - 1]?.marker?.[0] || mark === lines[i + 1]?.marker?.[0])) {
      if (block?.tagName !== 'ul') {
        block = { type: 'element', tagName: 'ul', properties: {}, children: [] }
        blocks.push(block)
      }
      block.children.push(listItem(line))
    } else {
      if (block?.tagName !== 'p') {
        block = { ...p, children: [] }
        blocks.push(block)
      } else {
        block.children.push({ type: 'text', value: '\n' })
      }
      block.children.push(...line.nodes)
    }
  }
  return blocks
}

/** Only prose and quoted replies. Leave existing lists, tables and code blocks alone. */
export function rehypeChatBullets() {
  return (tree: Root, file: { toString(): string }): void => {
    const source = file.toString()
    function visit(parent: Root | Element): void {
      parent.children = parent.children.flatMap((node) => {
        if (node.type !== 'element') return node
        if (node.tagName === 'blockquote') visit(node)
        return node.tagName === 'p' ? splitParagraph(node, source) : node
      })
    }
    visit(tree)
  }
}

import { $prose } from '@milkdown/utils'
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import type { Node } from '@milkdown/prose/model'
import { findRefs, refOfHref, type RefTarget } from '@slayzone/refs'

/**
 * SlayZone references in a markdown document (`@slayzone/refs`): links to
 * `slayzone://task/…` (and the other kinds) and prose like `task:1a2b3c4d` show as chips
 * and open in the app on click (⌘-click: in the background). `artifact:` links keep
 * their own chips (`milkdown-artifact-link.ts`); GitHub URLs stay plain links.
 */

const CHIP =
  'ref-link-chip cursor-pointer rounded-md border border-border bg-surface-2 px-1 py-px no-underline'

function targetAttrs(target: RefTarget): Record<string, string> {
  return {
    class: CHIP,
    'data-ref-kind': target.kind,
    'data-ref': target.ref,
    ...(target.repo ? { 'data-ref-repo': target.repo } : {})
  }
}

/** The document's reference ranges: linked ones and prose ones (never inside code). */
export function refDecorations(doc: Node): Decoration[] {
  const decos: Decoration[] = []
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'code_block' || node.type.name === 'fence') return false
    if (!node.isText || !node.text) return true
    if (parent?.type.spec.code) return true
    if (node.marks.some((m) => m.type.name === 'inlineCode' || m.type.name === 'code_inline'))
      return true
    const link = node.marks.find((m) => m.type.name === 'link')
    if (link) {
      const href = typeof link.attrs.href === 'string' ? link.attrs.href : ''
      const target = href.startsWith('slayzone://') ? refOfHref(href) : null
      if (target) decos.push(Decoration.inline(pos, pos + node.nodeSize, targetAttrs(target)))
      return true
    }
    for (const m of findRefs(node.text)) {
      if (m.form !== 'prefixed' && m.form !== 'scheme') continue
      decos.push(Decoration.inline(pos + m.start, pos + m.end, targetAttrs(m)))
    }
    return true
  })
  return decos
}

export function readRefTarget(el: Element): RefTarget | null {
  const chip = el.closest('.ref-link-chip')
  const kind = chip?.getAttribute('data-ref-kind')
  const ref = chip?.getAttribute('data-ref')
  if (!chip || !kind || !ref) return null
  const repo = chip.getAttribute('data-ref-repo')
  return { kind: kind as RefTarget['kind'], ref, ...(repo ? { repo } : {}) }
}

export function createRefLinkPlugin(
  onOpenRef: (target: RefTarget, opts: { background: boolean }) => boolean
) {
  return $prose(
    () =>
      new Plugin({
        key: new PluginKey('refLink'),
        state: {
          init: (_, state) => DecorationSet.create(state.doc, refDecorations(state.doc)),
          apply: (tr, prev) =>
            tr.docChanged ? DecorationSet.create(tr.doc, refDecorations(tr.doc)) : prev
        },
        props: {
          decorations(state) {
            return this.getState(state)
          },
          handleDOMEvents: {
            click(_view, event) {
              if (event.button !== 0) return false
              const target = readRefTarget(event.target as Element)
              if (!target) return false
              if (!onOpenRef(target, { background: event.metaKey || event.ctrlKey })) return false
              event.preventDefault()
              return true
            }
          }
        }
      })
  )
}

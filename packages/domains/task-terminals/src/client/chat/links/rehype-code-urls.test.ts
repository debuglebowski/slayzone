import { describe, expect, it } from 'vitest'
import { rehypeChatCodeUrls, type HastNode } from './rehype-code-urls'

const text = (value: string): HastNode => ({ type: 'text', value })
const el = (tagName: string, children: HastNode[], properties = {}): HastNode => ({
  type: 'element',
  tagName,
  properties,
  children
})
const run = (tree: HastNode): HastNode => {
  rehypeChatCodeUrls()(tree)
  return tree
}

describe('rehypeChatCodeUrls', () => {
  it('a code span holding only a URL becomes a bare link', () => {
    const tree = run(
      el('root', [el('p', [text('at '), el('code', [text(' https://a.com/x?b=1 ')])])])
    )
    expect(tree.children?.[0].children?.[1]).toEqual(
      el('a', [text('https://a.com/x?b=1')], { href: 'https://a.com/x?b=1', dataBare: 'true' })
    )
  })

  it('a URL inside longer code stays code, linked in place', () => {
    const tree = run(el('root', [el('p', [el('code', [text('curl https://a.com/health -v')])])]))
    expect(tree.children?.[0].children?.[0]).toEqual(
      el('code', [
        text('curl '),
        el('a', [text('https://a.com/health')], {
          href: 'https://a.com/health',
          dataCodeUrl: 'true'
        }),
        text(' -v')
      ])
    )
  })

  it('trailing punctuation is not part of the URL', () => {
    const tree = run(el('root', [el('p', [el('code', [text('see https://a.com/x.')])])]))
    const code = tree.children?.[0].children?.[0]
    expect(code?.children?.[1].properties).toEqual({ href: 'https://a.com/x', dataCodeUrl: 'true' })
    expect(code?.children?.[2]).toEqual(text('.'))
  })

  it('leaves code blocks, code inside links and URL-free code alone', () => {
    const block = el('root', [el('pre', [el('code', [text('https://a.com')])])])
    const inLink = el('root', [
      el('a', [el('code', [text('https://a.com')])], { href: 'https://b.com' })
    ])
    const plain = el('root', [el('p', [el('code', [text('npm i')])])])
    for (const tree of [block, inLink, plain]) {
      const before = JSON.stringify(tree)
      expect(JSON.stringify(run(tree))).toBe(before)
    }
  })
})

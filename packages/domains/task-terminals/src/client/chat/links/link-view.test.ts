import { describe, expect, it } from 'vitest'
import { describeChatLink } from './link-view'

const view = (href: string) => describeChatLink(href)

describe('describeChatLink: web kinds', () => {
  it('GitHub issue, release tag, repo, file', () => {
    expect(view('https://github.com/vercel/next.js/issues/58421')).toMatchObject({
      kind: 'github',
      main: 'vercel/next.js',
      sub: '#58421',
      target: 'https://github.com/vercel/next.js/issues/58421',
      faviconOrigin: 'https://github.com'
    })
    expect(view('https://github.com/vercel/next.js/releases/tag/v15.1.2')).toMatchObject({
      main: 'vercel/next.js',
      sub: 'v15.1.2'
    })
    expect(view('https://github.com/vercel/next.js')).toMatchObject({
      main: 'vercel/next.js',
      sub: ''
    })
    expect(view('https://github.com/a/b/blob/main/src/x.ts')).toMatchObject({
      main: 'a/b',
      sub: 'x.ts'
    })
    expect(view('https://github.com/')).toMatchObject({
      kind: 'github',
      main: 'github.com',
      sub: ''
    })
  })

  it('Figma file name, Linear issue id + title', () => {
    expect(view('https://www.figma.com/design/k3J9xQ/Chat-redesign?node-id=12-4031')).toMatchObject(
      {
        kind: 'figma',
        main: 'Chat redesign',
        faviconOrigin: 'https://www.figma.com'
      }
    )
    expect(view('https://linear.app/acme/issue/ENG-2214/link-styles-in-chat')).toMatchObject({
      kind: 'linear',
      main: 'ENG-2214',
      sub: 'link styles in chat'
    })
  })

  it('Slack, Gmail, Google Docs, YouTube, Stack Overflow', () => {
    expect(view('https://acme.slack.com/archives/C0CP692HHDG/p1797187004240439')).toMatchObject({
      kind: 'slack',
      main: 'Slack message',
      sub: 'acme'
    })
    expect(view('https://mail.google.com/mail/u/0/#all/1a270bf6')).toMatchObject({
      kind: 'mail',
      main: 'Email'
    })
    expect(view('https://docs.google.com/document/d/1aB2/edit')).toMatchObject({
      kind: 'gdoc',
      main: 'Google Doc'
    })
    expect(view('https://docs.google.com/spreadsheets/d/1aB2/edit')).toMatchObject({
      main: 'Google Sheet'
    })
    expect(view('https://www.youtube.com/watch?v=Xn3pL9kQ2cE')).toMatchObject({
      kind: 'video',
      main: 'YouTube video',
      sub: 'Xn3pL9kQ2cE'
    })
    expect(view('https://youtu.be/Xn3pL9kQ2cE')).toMatchObject({
      kind: 'video',
      sub: 'Xn3pL9kQ2cE'
    })
    expect(
      view('https://stackoverflow.com/questions/71706064/react-18-hydration-failed')
    ).toMatchObject({
      kind: 'qa',
      main: 'react 18 hydration failed'
    })
  })

  it('localhost: no favicon (http is blocked by the renderer CSP)', () => {
    expect(view('http://localhost:5173/chat?task=12')).toMatchObject({
      kind: 'local',
      main: 'localhost:5173',
      sub: '/chat',
      faviconOrigin: null
    })
    expect(view('http://127.0.0.1:4748/')).toMatchObject({
      kind: 'local',
      main: '127.0.0.1:4748',
      sub: ''
    })
  })

  it('docs sites and plain web: host + shortened path, www. dropped', () => {
    expect(
      view('https://developer.mozilla.org/en-US/docs/Web/CSS/text-underline-offset')
    ).toMatchObject({
      kind: 'docs',
      main: 'developer.mozilla.org',
      sub: '/…/text-underline-offset'
    })
    expect(view('https://www.example.com/pricing')).toMatchObject({
      kind: 'web',
      main: 'example.com',
      sub: '/pricing',
      faviconOrigin: 'https://www.example.com'
    })
    expect(view('https://example.com/')).toMatchObject({ main: 'example.com', sub: '' })
    expect(view('https://example.com/a%20b/c%20d')).toMatchObject({ sub: '/…/c d' })
  })

  it('plain http sites get no favicon', () => {
    expect(view('http://example.com/x')).toMatchObject({ kind: 'web', faviconOrigin: null })
  })
})

describe('describeChatLink: files and others', () => {
  it('file links: name + line, parent folders', () => {
    expect(view('src/app/layout.tsx#L42')).toEqual({
      kind: 'file',
      main: 'layout.tsx:42',
      sub: 'src/app',
      target: 'src/app/layout.tsx:42',
      faviconOrigin: null
    })
    expect(view('/Users/me/repo/packages/a/b.ts:10:3')).toMatchObject({
      main: 'b.ts:10',
      sub: '…/packages/a'
    })
    expect(view('README.md')).toMatchObject({ main: 'README.md', sub: '' })
    expect(view('file:///tmp/x.log')).toMatchObject({ kind: 'file', main: 'x.log', sub: '/tmp' })
  })

  it('mailto: the address, no favicon', () => {
    expect(view('mailto:sam@example.com')).toMatchObject({
      kind: 'mail',
      main: 'sam@example.com',
      faviconOrigin: null
    })
  })

  it('null for what is not a chip: threads, app refs, unknown schemes, empty, unparsable', () => {
    for (const href of [
      '',
      '#chat-thread:abc',
      '#top',
      'artifact:1234',
      'slayzone://task/ab12',
      'ftp://x',
      'https://'
    ])
      expect(view(href), href).toBeNull()
  })
})

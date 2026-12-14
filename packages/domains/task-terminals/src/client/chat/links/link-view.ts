import { classifyChatLink } from '../chat-link'

/**
 * What a link in a chat message points at, as its chip shows it. Each kind has a colour
 * (`LinkChip`); the kind is read from the URL alone, nothing is fetched.
 */
export type ChatLinkKind =
  | 'web'
  | 'docs'
  | 'github'
  | 'figma'
  | 'linear'
  | 'slack'
  | 'mail'
  | 'gdoc'
  | 'video'
  | 'qa'
  | 'local'
  | 'file'

export interface ChatLinkView {
  kind: ChatLinkKind
  /** The chip's label for a bare link (one written as its own URL). */
  main: string
  /** Muted detail after `main` (an issue number, a path); `''` for none. Truncates first. */
  sub: string
  /** The full target, for the tooltip. */
  target: string
  /** Origin whose `/favicon.ico` is the icon; null → the kind's own icon. Only https: the renderer's CSP blocks http images. */
  faviconOrigin: string | null
}

const DOCS_HOSTS =
  /(^|\.)(developer\.mozilla\.org|react\.dev|w3\.org|nodejs\.org|typescriptlang\.org|python\.org|rust-lang\.org)$|^docs\./

const GOOGLE_KINDS: Record<string, string> = {
  document: 'Google Doc',
  spreadsheets: 'Google Sheet',
  presentation: 'Google Slides',
  forms: 'Google Form'
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** A URL slug (`link-styles-in-chat`) as words. */
const words = (slug: string): string => decode(slug).replace(/[-_]+/g, ' ').trim()

/** `/pricing`, or `/…/last` for a deeper path. */
function shortPath(segments: string[]): string {
  const last = segments.at(-1)
  if (!last) return ''
  return segments.length > 1 ? `/…/${decode(last)}` : `/${decode(last)}`
}

function webView(href: string): ChatLinkView | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (!url.hostname) return null
  const host = url.hostname.replace(/^www\./, '')
  const s = url.pathname.split('/').filter(Boolean)
  const base = {
    target: href,
    faviconOrigin: url.protocol === 'https:' ? url.origin : null
  }
  const make = (kind: ChatLinkKind, main: string, sub = ''): ChatLinkView => ({
    kind,
    main,
    sub,
    ...base
  })

  if (host === 'github.com') {
    const repo = s.slice(0, 2).join('/')
    if (!repo) return make('github', 'github.com')
    if ((s[2] === 'issues' || s[2] === 'pull') && s[3]) return make('github', repo, `#${s[3]}`)
    if (s[2] === 'releases' && s[3] === 'tag' && s[4]) return make('github', repo, decode(s[4]))
    if ((s[2] === 'blob' || s[2] === 'tree') && s.length > 4)
      return make('github', repo, decode(s.at(-1) ?? ''))
    return make('github', repo)
  }
  if (host === 'figma.com' && s[2]) return make('figma', words(s[2]))
  if (host === 'linear.app' && s[1] === 'issue' && s[2])
    return make('linear', s[2], s[3] ? words(s[3]) : '')
  if (host.endsWith('.slack.com')) return make('slack', 'Slack message', host.split('.')[0])
  if (host === 'mail.google.com') return make('mail', 'Email')
  if (host === 'docs.google.com') return make('gdoc', GOOGLE_KINDS[s[0] ?? ''] ?? 'Google Docs')
  if (host === 'youtube.com' || host === 'm.youtube.com')
    return make('video', 'YouTube video', url.searchParams.get('v') ?? '')
  if (host === 'youtu.be') return make('video', 'YouTube video', s[0] ?? '')
  if (host === 'stackoverflow.com' && s[0] === 'questions' && s[2]) return make('qa', words(s[2]))
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(url.hostname))
    return make('local', url.host, url.pathname === '/' ? '' : url.pathname)
  return make(DOCS_HOSTS.test(host) ? 'docs' : 'web', host, shortPath(s))
}

function fileView(path: string, line?: number, col?: number): ChatLinkView {
  const parts = path.split(/[\\/]/)
  const name = parts.pop() || path
  const dirs = parts.filter(Boolean)
  const lead = path.startsWith('/') ? '/' : ''
  const sub =
    dirs.length > 2 ? `…/${dirs.slice(-2).join('/')}` : dirs.length ? lead + dirs.join('/') : ''
  const lineSuffix = line ? `:${line}` : ''
  return {
    kind: 'file',
    main: `${name}${lineSuffix}`,
    sub,
    target: `${path}${lineSuffix}${line && col ? `:${col}` : ''}`,
    faviconOrigin: null
  }
}

/** How a chat link renders as a chip; null when it is not one (a thread, an app reference, an unknown scheme). */
export function describeChatLink(href: string | undefined): ChatLinkView | null {
  if (!href) return null
  const link = classifyChatLink(href)
  switch (link.kind) {
    case 'web':
      return webView(link.url)
    case 'file':
      return fileView(link.path, link.line, link.col)
    case 'external': {
      if (!/^mailto:/i.test(link.url)) return null
      const address = decode(link.url.slice('mailto:'.length).split('?')[0])
      return address
        ? { kind: 'mail', main: address, sub: '', target: address, faviconOrigin: null }
        : null
    }
    default:
      return null
  }
}

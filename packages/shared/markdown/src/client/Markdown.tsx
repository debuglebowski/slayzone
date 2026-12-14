import { createElement, type ReactElement } from 'react'
import ReactMarkdown, { type ExtraProps, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import { mermaidCodeOverride } from './mermaidCodeOverride'
import { markdownUrlTransform } from './markdown-url'
import { remarkRefs, RefAnchor } from '@slayzone/refs/client'

// Every link goes through `RefAnchor`: a reference (`task:…`, `slayzone://…`, a GitHub PR
// URL) renders through the host's `RefRendererContext`, anything else as a plain anchor.
const baseComponents = { code: mermaidCodeOverride, a: RefAnchor }
const plainComponents = { code: mermaidCodeOverride }

const blockTags = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'table',
  'hr',
  'img'
] as const

// `tag` is only known at runtime, so its intrinsic attributes can't be named here.
// We read the hast `node` react-markdown passes (for the source line) and forward
// every other attribute verbatim, hence the open record.
type SourceLineProps = ExtraProps & Record<string, unknown>

function withSourceLine(tag: string): (props: SourceLineProps) => ReactElement {
  const Component = ({ node, ...rest }: SourceLineProps): ReactElement =>
    createElement(tag, { 'data-source-line': node?.position?.start?.line, ...rest })
  Component.displayName = `MarkdownSourceLine(${tag})`
  return Component
}

const sourceLineComponents = Object.fromEntries(blockTags.map((t) => [t, withSourceLine(t)]))

/** What a host adds to the renderer: remark plugins (run after GFM) and element overrides. */
export interface MarkdownExtensions {
  /** Pass a stable (module-level) list: a new one re-renders every message. */
  remarkPlugins?: NonNullable<Options['remarkPlugins']>
  /** Element overrides on top of the built-in ones (stable, like `remarkPlugins`). */
  components?: Options['components']
  /** Rehype plugins, run after raw HTML is parsed (stable, like `remarkPlugins`). */
  rehypePlugins?: NonNullable<Options['rehypePlugins']>
}

const GFM_REFS = [remarkGfm, remarkRefs]
const GFM_ONLY = [remarkGfm]
const RAW = [rehypeRaw]

export function Markdown({
  children,
  attachSourceLines,
  refs = true,
  remarkPlugins,
  rehypePlugins,
  components: extraComponents
}: {
  children: string
  attachSourceLines?: boolean
  /**
   * References in prose (`task:1a2b3c4d`, `artifact:…`, a GitHub PR URL) render as the
   * host's chips (`@slayzone/refs`). Off: they stay text and links stay plain anchors.
   */
  refs?: boolean
} & MarkdownExtensions) {
  const own = refs ? baseComponents : plainComponents
  const base = attachSourceLines ? { ...sourceLineComponents, ...own } : own
  const components = extraComponents ? { ...base, ...extraComponents } : base
  const builtIn = refs ? GFM_REFS : GFM_ONLY
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins ? [...builtIn, ...remarkPlugins] : builtIn}
      rehypePlugins={rehypePlugins ? [...RAW, ...rehypePlugins] : RAW}
      components={components}
      urlTransform={markdownUrlTransform}
    >
      {children}
    </ReactMarkdown>
  )
}

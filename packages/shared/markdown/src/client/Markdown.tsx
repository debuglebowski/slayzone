import { createElement, type ReactElement } from 'react'
import ReactMarkdown, { type ExtraProps, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import { mermaidCodeOverride } from './mermaidCodeOverride'
import { markdownUrlTransform } from './markdown-url'

const baseComponents = { code: mermaidCodeOverride }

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
}

const GFM_ONLY = [remarkGfm]

export function Markdown({
  children,
  attachSourceLines,
  remarkPlugins,
  components: extraComponents
}: {
  children: string
  attachSourceLines?: boolean
} & MarkdownExtensions) {
  const base = attachSourceLines ? { ...sourceLineComponents, ...baseComponents } : baseComponents
  const components = extraComponents ? { ...base, ...extraComponents } : base
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins ? [remarkGfm, ...remarkPlugins] : GFM_ONLY}
      rehypePlugins={[rehypeRaw]}
      components={components}
      urlTransform={markdownUrlTransform}
    >
      {children}
    </ReactMarkdown>
  )
}

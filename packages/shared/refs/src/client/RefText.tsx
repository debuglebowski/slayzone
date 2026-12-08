import type { ComponentProps, ReactNode } from 'react'
import { refOfHref } from '../grammar'
import { splitRefs } from '../split'
import { Ref } from './context'

/**
 * Plain text (a user's prompt, an Inbox question) with its references through the host's
 * renderer; code stays as written. `renderText` draws the prose pieces (and a reference's
 * fallback), e.g. with search hits marked.
 */
export function RefText({
  text,
  renderText
}: {
  text: string
  renderText?: (text: string) => ReactNode
}): React.JSX.Element {
  const draw = renderText ?? ((s: string) => s)
  const segments = splitRefs(text)
  if (segments.length === 1 && typeof segments[0] === 'string') return <>{draw(text)}</>
  return (
    <>
      {segments.map((s, i) =>
        typeof s === 'string' ? (
          <span key={i}>{draw(s)}</span>
        ) : (
          <Ref key={i} target={s} label={null} fallback={draw(s.text)} />
        )
      )}
    </>
  )
}

/** react-markdown's props for an `a`: the anchor's, its hast `node`, our data attributes. */
export type RefAnchorProps = ComponentProps<'a'> & {
  node?: unknown
  'data-ref-kind'?: string
  'data-ref'?: string
  'data-ref-repo'?: string
  'data-ref-bare'?: string
}

/** The text of a link's children when it is plain text (an autolink's is its URL). */
function plainText(children: ReactNode): string | null {
  if (typeof children === 'string') return children.trim()
  if (Array.isArray(children) && children.every((c) => typeof c === 'string'))
    return children.join('').trim()
  return null
}

/**
 * Every link in rendered markdown: a reference (a `slayzone://` / `artifact:` link, a GitHub
 * PR or commit URL, or one `remarkRefs` made from prose) renders through the host's renderer;
 * anything else as the plain anchor it was.
 */
export function RefAnchor({ node: _node, ...props }: RefAnchorProps): React.JSX.Element {
  // `remarkRefs` writes the link form as the href, so the href alone names the target.
  const target = refOfHref(props.href)
  if (!target) return <a {...props} />
  const {
    'data-ref-kind': _kind,
    'data-ref': _ref,
    'data-ref-repo': _repo,
    'data-ref-bare': bareAttr,
    ...anchor
  } = props
  // Bare: written as plain text, or an autolink whose text is its own URL.
  const bare = bareAttr === 'true' || plainText(props.children) === props.href
  return (
    <Ref
      target={target}
      label={bare ? null : props.children}
      fallback={bareAttr === 'true' ? <>{props.children}</> : <a {...anchor} />}
    />
  )
}

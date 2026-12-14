import { Children, isValidElement, type ReactNode } from 'react'
import { refOfHref } from '@slayzone/refs'
import { RefAnchor, type RefAnchorProps } from '@slayzone/refs/client'
import { cn } from '@slayzone/ui'
import { describeChatLink } from './link-view'
import { INLINE_LINK, LinkChip } from './LinkChip'

type ChatAnchorProps = RefAnchorProps & {
  'data-bare'?: string
  'data-code-url'?: string
  'data-file-citation-path'?: string
}

/** The text of a link's children when it is plain text (an autolink's is its URL). */
function plainText(children: ReactNode): string | null {
  if (typeof children === 'string') return children.trim()
  if (Array.isArray(children) && children.every((c) => typeof c === 'string'))
    return children.join('').trim()
  return null
}

/** True when the label holds an image (a badge, a screenshot): a chip cannot hold it. */
function hasImage(children: ReactNode): boolean {
  let found = false
  Children.forEach(children, (child) => {
    if (found || !isValidElement(child)) return
    if (child.type === 'img') found = true
    else found = hasImage((child.props as { children?: ReactNode }).children)
  })
  return found
}

/**
 * Every link in a chat message's markdown. App references (`task:…`, `artifact:…`, a
 * GitHub PR) stay the shared reference chips; a web link, a file or an email address is a
 * `LinkChip`; a URL inside code and anything a chip cannot show stay inline, in link colour.
 */
export function ChatLinkAnchor(props: ChatAnchorProps): React.JSX.Element {
  if (refOfHref(props.href)) return <RefAnchor {...props} />
  const {
    node: _node,
    children,
    'data-bare': bareAttr,
    'data-code-url': codeUrl,
    ...anchor
  } = props
  // A Codex file citation is already a chip of its own (`codex-file-citations`).
  if (anchor['data-file-citation-path'] !== undefined) return <a {...anchor}>{children}</a>
  const view = codeUrl ? null : describeChatLink(anchor.href)
  if (!view || hasImage(children))
    return (
      <a {...anchor} data-code-url={codeUrl} className={cn(INLINE_LINK, anchor.className)}>
        {children}
      </a>
    )
  const bare = bareAttr === 'true' || plainText(children) === anchor.href
  return <LinkChip view={view} label={bare ? null : children} anchor={anchor} />
}

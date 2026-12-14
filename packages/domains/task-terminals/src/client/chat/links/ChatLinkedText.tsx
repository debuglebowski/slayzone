import type { ReactNode } from 'react'
import { URL_REGEX } from '@slayzone/terminal-contracts'
import { describeChatLink } from './link-view'
import { LinkChip } from './LinkChip'

const URL_G = new RegExp(URL_REGEX.source, 'g')

/**
 * Plain text (a user's message) with each URL in it as a bare `LinkChip`; `renderText`
 * draws the text between them (e.g. with search hits marked).
 */
export function ChatLinkedText({
  text,
  renderText
}: {
  text: string
  renderText: (text: string) => ReactNode
}): React.JSX.Element {
  const out: ReactNode[] = []
  let cursor = 0
  for (const m of text.matchAll(URL_G)) {
    const start = m.index ?? 0
    const view = describeChatLink(m[0])
    if (!view) continue
    if (start > cursor)
      out.push(<span key={`t${cursor}`}>{renderText(text.slice(cursor, start))}</span>)
    out.push(<LinkChip key={`l${start}`} view={view} label={null} anchor={{ href: m[0] }} />)
    cursor = start + m[0].length
  }
  if (cursor === 0) return <>{renderText(text)}</>
  if (cursor < text.length)
    out.push(<span key={`t${cursor}`}>{renderText(text.slice(cursor))}</span>)
  return <>{out}</>
}

import { GhMarkdown } from '@slayzone/markdown/client'
import { ChatLinkAnchor } from './ChatLinkAnchor'
import { rehypeChatCodeUrls } from './rehype-code-urls'

const COMPONENTS = { a: ChatLinkAnchor }
const REHYPE = [rehypeChatCodeUrls]

/** Markdown in a chat message: `GhMarkdown` with links as chips (`ChatLinkAnchor`). */
export function ChatMarkdown({ children }: { children: string }): React.JSX.Element {
  return (
    <GhMarkdown components={COMPONENTS} rehypePlugins={REHYPE}>
      {children}
    </GhMarkdown>
  )
}

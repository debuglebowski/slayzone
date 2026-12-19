import { GhMarkdown } from '@slayzone/markdown/client'
import { ChatLinkAnchor } from './ChatLinkAnchor'
import { rehypeChatBullets } from './rehype-chat-bullets'
import { rehypeChatCodeUrls } from './rehype-code-urls'

const COMPONENTS = { a: ChatLinkAnchor }
const REHYPE = [rehypeChatCodeUrls, rehypeChatBullets]

/** Chat adds link chips and plain-text bullet lists to the shared Markdown renderer. */
export function ChatMarkdown({ children }: { children: string }): React.JSX.Element {
  return (
    <GhMarkdown components={COMPONENTS} rehypePlugins={REHYPE}>
      {children}
    </GhMarkdown>
  )
}

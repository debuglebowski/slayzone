import { Suspense, createContext, use, type ComponentType } from 'react'
import type { TurnArtifact } from '@slayzone/terminal/chat-activity'
import { useChatView } from '../ChatViewContext'

/**
 * Artifacts an agent created, shown inline under the turn that made them
 * (`ActivityTurn.artifacts`). The chat knows no artifacts: the page hosting it
 * provides the card (`ChatArtifactCardContext`) — the task page's resolves the
 * reference against the task's artifacts and renders the content, whole when it
 * fits the chat, else a preview; a click opens it in the artifact panel. No
 * card, or a reference to no artifact of the task: nothing shows.
 */
export interface ChatArtifactCardProps {
  taskId: string
  /** The artifact id, or the CLI's short prefix of it. */
  artifactRef: string
  /** The title the CLI printed (the card shows the artifact's current one once found). */
  title: string
  /** Open the artifact in the task's artifact panel. */
  onOpen: (artifactId: string) => void
  /** Open a link clicked inside the artifact in the in-app browser (else the system's). */
  onOpenUrl?: (url: string) => void
}

export const ChatArtifactCardContext = createContext<ComponentType<ChatArtifactCardProps> | null>(
  null
)

export function TurnArtifacts({ artifacts }: { artifacts: readonly TurnArtifact[] }) {
  const Card = use(ChatArtifactCardContext)
  const { taskId, onOpenArtifact, onOpenUrl, showArtifacts = true } = useChatView()
  if (!Card || !taskId || !onOpenArtifact || !showArtifacts || artifacts.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 py-1" data-testid="chat-turn-artifacts">
      {artifacts.map((artifact) => (
        // The card may be a lazy chunk: it loads without suspending the chat.
        <Suspense key={artifact.ref} fallback={null}>
          <Card
            taskId={taskId}
            artifactRef={artifact.ref}
            title={artifact.title}
            onOpen={onOpenArtifact}
            onOpenUrl={onOpenUrl}
          />
        </Suspense>
      ))}
    </div>
  )
}

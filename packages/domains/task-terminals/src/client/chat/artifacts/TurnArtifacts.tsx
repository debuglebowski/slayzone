import { Suspense, createContext, use, useId, type ComponentType } from 'react'
import { ChevronRight, Paperclip } from 'lucide-react'
import { cn } from '@slayzone/ui'
import type { TurnArtifact } from '@slayzone/terminal/chat-activity'
import { useChatView } from '../ChatViewContext'
import { useRowUiState } from '../row-ui-state'
import { TurnFooterPanel } from '../turn-footer'

/**
 * Artifacts an agent created, under the turn that made them
 * (`ActivityTurn.artifacts`): an "Artifacts" toggle in the turn's footer, beside
 * "Activities", whose cards show below it. Always there; it starts open when the
 * user's "Expand artifacts in chat" is on (the default), else closed. Closing
 * it hides them all, a card's minimize shrinks that one to its header. What is open,
 * expanded or minimized is kept per row ("Collapse all" closes the toggle and
 * every expanded card).
 *
 * The chat knows no artifacts: the page hosting it provides the card
 * (`ChatArtifactHostContext`) — the task page's resolves the reference against
 * the task's artifacts and renders the content, whole when it fits the chat, else
 * a preview it can expand; it opens it in the artifact panel or a panel of its
 * own. No host, or a reference to no artifact of the task: nothing shows.
 */
export interface ChatArtifactCardProps {
  taskId: string
  /** The artifact id, or the CLI's short prefix of it. */
  artifactRef: string
  /** The title the CLI printed (the card shows the artifact's current one once found). */
  title: string
  /** Open the artifact in the task's artifact panel. */
  onOpen: (artifactId: string) => void
  /** Open the artifact in a new panel of its own. Absent: the host can't. */
  onOpenInNewPanel?: (artifactId: string) => void
  /** Open a link clicked inside the artifact in the in-app browser (else the system's). */
  onOpenUrl?: (url: string) => void
  /** Shown whole rather than as a preview the chat's height. */
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  /** Shrunk to its header. */
  minimized: boolean
  onMinimizedChange: (minimized: boolean) => void
}

/** What the page hosting a chat provides for its artifacts. */
export interface ChatArtifactHost {
  Card: ComponentType<ChatArtifactCardProps>
  /** Open an artifact in a new panel of its own. Absent: the page can't add panels. */
  openInNewPanel?: (artifactId: string) => void
}

export const ChatArtifactHostContext = createContext<ChatArtifactHost | null>(null)

/** Whether a turn's artifacts show at all (the footer counts on it). */
export function useTurnArtifactsShown(artifacts: readonly TurnArtifact[]): boolean {
  const host = use(ChatArtifactHostContext)
  const { taskId, onOpenArtifact } = useChatView()
  return Boolean(host && taskId && onOpenArtifact && artifacts.length > 0)
}

export function TurnArtifacts({
  artifacts,
  turnKey
}: {
  artifacts: readonly TurnArtifact[]
  turnKey?: string
}) {
  const shown = useTurnArtifactsShown(artifacts)
  const { expandArtifacts = true } = useChatView()
  const [expanded, setExpanded] = useRowUiState('artifacts', expandArtifacts, false, turnKey)
  const id = useId()
  if (!shown) return null
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
        className="flex w-fit max-w-full items-center gap-2 rounded-lg border border-border bg-card/40 px-3 py-1.5 text-left text-xs text-muted-foreground shadow-sm hover:bg-muted/50"
        data-testid="chat-turn-artifacts-toggle"
      >
        <Paperclip className="size-3 shrink-0" />
        <span className="font-medium text-foreground">Artifacts</span>
        <span>{artifacts.length}</span>
        <ChevronRight
          className={cn(
            'size-3 transition-transform motion-reduce:transition-none',
            expanded && 'rotate-90'
          )}
        />
      </button>
      <TurnFooterPanel>
        <div
          id={id}
          hidden={!expanded}
          className="order-3 mx-5 mt-8 mb-5 flex min-w-0 basis-full flex-col items-stretch gap-2"
          data-testid="chat-turn-artifacts"
        >
          {expanded &&
            artifacts.map((artifact) => (
              <TurnArtifactCard key={artifact.ref} artifact={artifact} turnKey={turnKey} />
            ))}
        </div>
      </TurnFooterPanel>
    </>
  )
}

function TurnArtifactCard({ artifact, turnKey }: { artifact: TurnArtifact; turnKey?: string }) {
  const host = use(ChatArtifactHostContext)
  const { taskId, onOpenArtifact, onOpenUrl } = useChatView()
  const [expanded, setExpanded] = useRowUiState(
    `artifact-expanded:${artifact.ref}`,
    false,
    false,
    turnKey
  )
  const [minimized, setMinimized] = useRowUiState(
    `artifact-minimized:${artifact.ref}`,
    false,
    undefined,
    turnKey
  )
  if (!host || !taskId || !onOpenArtifact) return null
  const { Card, openInNewPanel } = host
  return (
    // The card may be a lazy chunk: it loads without suspending the chat.
    <Suspense fallback={null}>
      <Card
        taskId={taskId}
        artifactRef={artifact.ref}
        title={artifact.title}
        onOpen={onOpenArtifact}
        onOpenUrl={onOpenUrl}
        expanded={expanded}
        onExpandedChange={setExpanded}
        minimized={minimized}
        onMinimizedChange={setMinimized}
        {...(openInNewPanel ? { onOpenInNewPanel: openInNewPanel } : {})}
      />
    </Suspense>
  )
}

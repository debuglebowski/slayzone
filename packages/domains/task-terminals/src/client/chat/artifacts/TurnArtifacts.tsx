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
 * "Activities", whose cards show below it. Open by default; closing it dismisses
 * the cards (kept per row, and "Collapse all" closes it too). The chat knows no
 * artifacts: the page hosting it provides the card (`ChatArtifactCardContext`) —
 * the task page's resolves the reference against the task's artifacts and
 * renders the content, whole when it fits the chat, else a preview; a click opens
 * it in the artifact panel. No card, a reference to no artifact of the task, or
 * the user's "Show artifacts inline" off: nothing shows.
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

/** Whether a turn's artifacts show at all (the footer counts on it). */
export function useTurnArtifactsShown(artifacts: readonly TurnArtifact[]): boolean {
  const Card = use(ChatArtifactCardContext)
  const { taskId, onOpenArtifact, showArtifacts = true } = useChatView()
  return Boolean(Card && taskId && onOpenArtifact && showArtifacts && artifacts.length > 0)
}

export function TurnArtifacts({ artifacts }: { artifacts: readonly TurnArtifact[] }) {
  const Card = use(ChatArtifactCardContext)
  const { taskId, onOpenArtifact, onOpenUrl } = useChatView()
  const shown = useTurnArtifactsShown(artifacts)
  const [expanded, setExpanded] = useRowUiState('artifacts', true, false)
  const id = useId()
  if (!shown || !Card || !taskId || !onOpenArtifact) return null
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
        className="flex w-fit max-w-full items-center gap-2 rounded-lg border border-border/50 bg-card/40 px-3 py-1.5 text-left text-xs text-muted-foreground shadow-sm hover:bg-muted/50"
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
          className="order-3 flex min-w-0 basis-full flex-col gap-2"
          data-testid="chat-turn-artifacts"
        >
          {expanded &&
            artifacts.map((artifact) => (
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
      </TurnFooterPanel>
    </>
  )
}

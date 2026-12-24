import { useState, useCallback, useRef, forwardRef, useImperativeHandle } from 'react'
import { Terminal, type TerminalHandle } from '@slayzone/terminal/client/LazyTerminal'
import { useHubId } from '@slayzone/transport/client'
import type { TerminalTab } from '../shared/types'
import { isChatSupported } from '../shared/chat-modes'
import { TerminalContextMenu } from './TerminalContextMenu'
// Task detail already loads lazily. Keep its primary chat content in that load;
// a second Suspense boundary adds a visible fallback pause on the first open.
import { ChatPanel, type ChatPanelHandle } from './chat/ChatPanel'
import { TerminalStarter } from './TerminalStarter'
import { createHandleRefRegistry, handleRefFor } from './handle-ref-registry'

interface PaneProps {
  tab: TerminalTab
  taskId: string
  sessionId: string
  cwd: string
  conversationId?: string | null
  existingConversationId?: string | null
  supportsSessionId?: boolean
  providerFlags?: string
  executionContext?: import('@slayzone/terminal-contracts').ExecutionContext | null
  permissionNotice?: string | null
  /** Owning task is temporary — gates auto-start off (regular-task-only). */
  isTemporary?: boolean
  onStartFresh?: () => void
  onReady?: (api: {
    sendInput: (text: string) => Promise<void>
    write: (data: string) => Promise<boolean>
    focus: () => void
    clearBuffer: () => Promise<void>
  }) => void
  onFirstInput?: () => void
  onRetry?: () => void
  /** Remount this pane (the "Session not attached" overlay's Restart / Attach). */
  onRemount?: () => void
  // Context menu callbacks
  onSplit?: () => void
  onNewGroup?: () => void
  onClose?: (() => void) | null
  onRename?: (() => void) | null
  onResetSession?: (() => void) | null
  /** The main agent's hand-off ("Continue in chat" / "Continue in terminal"). */
  onHandoff?: (() => void) | null
  /** Open the task's sessions sidebar (absent: nothing to pick from). */
  onShowSessions?: (() => void) | null
  /** Bumped to remount the pane (a secondary tab's session reset / switch). */
  remountKey?: number
}

export interface TerminalSplitGroupHandle {
  focus: (sessionId?: string) => void
}

interface TerminalSplitGroupProps {
  panes: PaneProps[]
  isActive?: boolean
  prefetchOnly?: boolean
  /** Panel is mid-resize — pause xterm re-fit in each pane (no remount). */
  paused?: boolean
  /**
   * Black out each terminal pane while `paused`: the paused xterm would show a stale,
   * mis-sized grid. Chat panes are DOM and reflow live, so they are never covered.
   */
  coverPausedTerminals?: boolean
  onAttached?: (api: { sessionId: string; focus: () => void }) => void
  onOpenUrl?: (url: string) => void
  onOpenFile?: (filePath: string, options?: { position?: { line: number; col?: number } }) => void
  onOpenArtifact?: (artifactId: string) => void
  onOpenTask?: (taskRef: string) => void
  onUnlinkWorktree?: () => Promise<void>
  onUnlinkWorktreeKeepAgent?: () => Promise<void>
}

export const TerminalSplitGroup = forwardRef<TerminalSplitGroupHandle, TerminalSplitGroupProps>(
  function TerminalSplitGroup(
    {
      panes,
      isActive,
      prefetchOnly,
      paused,
      coverPausedTerminals,
      onAttached,
      onOpenUrl,
      onOpenFile,
      onOpenArtifact,
      onOpenTask,
      onUnlinkWorktree,
      onUnlinkWorktreeKeepAgent
    },
    ref
  ) {
    const hubId = useHubId()
    const [sizes, setSizes] = useState<number[]>(() => panes.map(() => 100 / panes.length))
    const containerRef = useRef<HTMLDivElement>(null)
    const draggingRef = useRef<{ index: number; startX: number; startSizes: number[] } | null>(null)
    // Terminal handles keyed by sessionId, chat handles by tab id.
    const [paneRefs] = useState(createHandleRefRegistry<TerminalHandle>)
    const [chatRefs] = useState(createHandleRefRegistry<ChatPanelHandle>)

    const isChatPane = (pane: PaneProps): boolean => isChatSupported(pane.tab.mode)

    useImperativeHandle(ref, () => ({
      focus: (sessionId?: string) => {
        const id = sessionId ?? panes[0]?.sessionId
        if (!id) return
        const pane = panes.find((p) => p.sessionId === id)
        if (pane && isChatPane(pane)) {
          chatRefs.get(pane.tab.id)?.current?.focus()
        } else {
          paneRefs.get(id)?.current?.focus()
        }
      }
    }))

    // Reset sizes when pane count changes
    const [prevCount, setPrevCount] = useState(panes.length)
    if (panes.length !== prevCount) {
      setPrevCount(panes.length)
      setSizes(panes.map(() => 100 / panes.length))
    }

    const handleMouseDown = useCallback(
      (index: number, e: React.MouseEvent) => {
        e.preventDefault()
        draggingRef.current = {
          index,
          startX: e.clientX,
          startSizes: [...sizes]
        }

        const handleMouseMove = (e: MouseEvent) => {
          if (!draggingRef.current || !containerRef.current) return
          const { index, startX, startSizes } = draggingRef.current
          const containerWidth = containerRef.current.getBoundingClientRect().width
          const deltaPercent = ((e.clientX - startX) / containerWidth) * 100

          const newSizes = [...startSizes]
          const minSize = 10

          let leftSize = startSizes[index] + deltaPercent
          let rightSize = startSizes[index + 1] - deltaPercent

          if (leftSize < minSize) {
            leftSize = minSize
            rightSize = startSizes[index] + startSizes[index + 1] - minSize
          }
          if (rightSize < minSize) {
            rightSize = minSize
            leftSize = startSizes[index] + startSizes[index + 1] - minSize
          }

          newSizes[index] = leftSize
          newSizes[index + 1] = rightSize
          setSizes(newSizes)
        }

        const handleMouseUp = () => {
          draggingRef.current = null
          document.removeEventListener('mousemove', handleMouseMove)
          document.removeEventListener('mouseup', handleMouseUp)
          document.body.style.cursor = ''
          document.body.style.userSelect = ''
        }

        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
        document.addEventListener('mousemove', handleMouseMove)
        document.addEventListener('mouseup', handleMouseUp)
      },
      [sizes]
    )

    const renderPane = (pane: PaneProps) => {
      if (isChatPane(pane)) {
        return (
          <ChatPanel
            ref={handleRefFor(chatRefs, pane.tab.id)}
            key={JSON.stringify([hubId, pane.taskId, pane.tab.id, pane.tab.mode])}
            tabId={pane.tab.id}
            taskId={pane.taskId}
            mode={pane.tab.mode}
            cwd={pane.cwd}
            isActive={isActive}
            prefetchOnly={prefetchOnly}
            providerFlagsOverride={pane.providerFlags ?? null}
            permissionNotice={pane.permissionNotice ?? null}
            onOpenUrl={onOpenUrl}
            onOpenFile={onOpenFile}
            onOpenArtifact={onOpenArtifact}
            onOpenTask={onOpenTask}
            onUnlinkWorktree={onUnlinkWorktree}
            onUnlinkWorktreeKeepAgent={onUnlinkWorktreeKeepAgent}
            agentState={pane.tab.agentState}
            isMain={pane.tab.isMain}
            isTemporary={pane.isTemporary}
            {...(pane.tab.chatFontSize != null ? { fontSize: pane.tab.chatFontSize } : {})}
            {...(pane.onHandoff ? { onHandoff: pane.onHandoff } : {})}
            {...(pane.onShowSessions ? { onShowSessions: pane.onShowSessions } : {})}
            {...(pane.onReady ? { onReady: pane.onReady } : {})}
          />
        )
      }

      const hasContextMenu = pane.onSplit && pane.onNewGroup
      const terminalRef = handleRefFor(paneRefs, pane.sessionId)
      // Lazy-spawn gate: only the main AI-mode tab. Splits / extra groups /
      // plain `terminal` mode keep eager spawn (user-driven).
      const shouldGate = pane.tab.isMain && pane.tab.mode !== 'terminal'
      const TerminalCmp = shouldGate ? TerminalStarter : Terminal
      // `agentState` (from terminal_tabs) + the startup mode tell TerminalStarter
      // whether to auto-mount instead of showing the Start chip — e.g. restores
      // warm agents after a crash or quit. Only meaningful when gating.
      const terminal = (
        <TerminalCmp
          ref={terminalRef}
          // With the mode, like the chat above: another agent in the same tab is a new
          // pane, mounted once, when the tab's mode changes. Whoever switched the agent
          // must not remount it again: that second mount starts the agent twice.
          key={`${pane.sessionId}#${pane.remountKey ?? 0}#${pane.tab.mode}`}
          sessionId={pane.sessionId}
          cwd={pane.cwd}
          mode={pane.tab.mode}
          conversationId={pane.conversationId}
          existingConversationId={pane.existingConversationId}
          supportsSessionId={pane.supportsSessionId}
          providerFlags={pane.providerFlags}
          executionContext={pane.executionContext}
          isActive={isActive}
          paused={paused}
          onAttached={onAttached}
          onStartFresh={pane.onStartFresh}
          onReady={pane.onReady}
          onFirstInput={pane.onFirstInput}
          onRetry={pane.onRetry}
          onRemount={pane.onRemount}
          onOpenUrl={onOpenUrl}
          onOpenFile={onOpenFile}
          {...(shouldGate
            ? {
                agentState: pane.tab.agentState,
                isTemporary: pane.isTemporary
              }
            : {})}
        />
      )

      if (!hasContextMenu) return terminal

      return (
        <TerminalContextMenu
          terminalRef={terminalRef}
          sessionId={pane.sessionId}
          mode={pane.tab.mode}
          conversationId={pane.conversationId}
          onSplit={pane.onSplit!}
          onNewGroup={pane.onNewGroup!}
          onClose={pane.onClose ?? null}
          onRename={pane.onRename ?? null}
          onResetSession={pane.onResetSession ?? null}
          onHandoff={pane.onHandoff ?? null}
        >
          <div className="h-full">{terminal}</div>
        </TerminalContextMenu>
      )
    }

    // One tree shape for every pane count: a pane keeps its position (keyed
    // wrapper → same parent) when the group splits or unsplits, so React keeps
    // it mounted — a chat doesn't re-hydrate, a terminal doesn't reattach.
    return (
      <div ref={containerRef} className="h-full flex">
        {panes.map((pane, i) => (
          <div
            key={pane.sessionId}
            className="flex"
            style={{ width: `${sizes[i]}%` }}
            data-session-id={pane.sessionId}
          >
            <div className="relative flex-1 min-w-0">
              {renderPane(pane)}
              {/* The terminal stays mounted underneath (active group, focused pane
                  kept) while `paused` skips its xterm fit churn. */}
              {paused && coverPausedTerminals && !isChatPane(pane) && (
                <div data-testid="agent-resize-cover" className="absolute inset-0 z-10 bg-black" />
              )}
            </div>
            {i < panes.length - 1 && (
              <div
                className="w-1 cursor-col-resize bg-accent dark:bg-accent hover:bg-blue-400 dark:hover:bg-blue-500 transition-colors shrink-0"
                onMouseDown={(e) => handleMouseDown(i, e)}
              />
            )}
          </div>
        ))}
      </div>
    )
  }
)

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { HubScope, useHubRegistryStore, useSubscription } from '@slayzone/transport/client'
import { useSessionState } from '@slayzone/terminal/client'
import { useStableCallback } from '@slayzone/ui'
import { Terminal } from '@slayzone/terminal/client/LazyTerminal'
import type { AgentId } from '@slayzone/terminal-contracts'
import { useTRPC, useTRPCClient } from '../trpc'
import { FloatingGlobalAgentPanelCollapsed } from './FloatingGlobalAgentPanelCollapsed'
import { FloatingGlobalAgentPanelCollapsedIcon } from './FloatingGlobalAgentPanelCollapsedIcon'
import { FloatingPanelIconButton } from './FloatingPanelIconButton'
import { GlobalAgentHubUnavailable } from './GlobalAgentHubUnavailable'

/**
 * Wait before showing the terminal after an expand, so the native window has grown
 * first (the terminal would otherwise fit itself to the collapsed size).
 */
const REVEAL_AFTER_EXPAND_MS = 150

type WidgetStyle = 'widget' | 'icon'

interface ShownSession {
  sessionId: string
  cwd: string
  mode: string
  hubId: string | null
}

/** The host answers `unknown`; only a well-formed session replaces the shown one. */
function readSession(raw: unknown): ShownSession | null {
  if (raw === null || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.sessionId !== 'string') return null
  return {
    sessionId: r.sessionId,
    cwd: typeof r.cwd === 'string' ? r.cwd : '',
    mode: typeof r.mode === 'string' ? r.mode : 'claude-code',
    hubId: typeof r.hubId === 'string' ? r.hubId : null
  }
}

function readStyle(raw: unknown): WidgetStyle | null {
  if (raw === null || typeof raw !== 'object') return null
  const style = (raw as { style?: unknown }).style
  return style === 'icon' || style === 'widget' ? style : null
}

/** The host's state broadcast is the source of truth: a failed call changes nothing. */
function ignoreHostRefusal(): void {
  // Nothing to roll back.
}

/** The root of the floating window: the global agent, collapsed or as a mini panel. */
export function FloatingGlobalAgentPanel(): ReactNode {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const defaultHubId = useHubRegistryStore((s) => s.defaultHubId)

  const [shown, setShown] = useState<ShownSession | null>(null)
  const [style, setStyle] = useState<WidgetStyle>('widget')
  const [collapsed, setCollapsed] = useState(true)
  const [revealed, setRevealed] = useState(false)
  const [detachMode, setDetachMode] = useState<'auto' | 'manual' | null>(null)
  const [hasCustomSize, setHasCustomSize] = useState(false)
  // Only the newest load may apply: an older one resolving late must not win.
  const loadGeneration = useRef(0)

  const agentState = useSessionState(shown?.sessionId ?? '')

  const loadSessionThenConfig = useStableCallback((): void => {
    loadGeneration.current += 1
    const generation = loadGeneration.current
    const isCurrent = (): boolean => generation === loadGeneration.current
    void client.app.floatingAgent.getSession
      .query()
      .then((rawSession) => {
        if (!isCurrent()) return
        const next = readSession(rawSession)
        if (next) setShown(next)
        return client.app.floatingAgent.getConfig.query().then((rawConfig) => {
          if (!isCurrent()) return
          const nextStyle = readStyle(rawConfig)
          if (nextStyle) setStyle(nextStyle)
        })
      })
      .catch(() => {
        // Keep what is shown; the next session-changed retries.
      })
  })

  const applyFloatingState = useStableCallback(
    (s: { mode: 'auto' | 'manual' | null; hasCustomSize: boolean }): void => {
      setDetachMode(s.mode)
      setHasCustomSize(s.hasCustomSize)
    }
  )

  // Initial load; later ones follow onSessionChanged.
  useEffect(() => {
    loadSessionThenConfig()
  }, [loadSessionThenConfig])
  useEffect(() => {
    let live = true
    void client.app.floatingAgent.getState
      .query()
      .then((s) => {
        if (live) applyFloatingState(s)
      })
      .catch(() => {
        // The onState subscription brings it.
      })
    return () => {
      live = false
    }
  }, [client, applyFloatingState])

  useSubscription(
    trpc.app.floatingAgent.onSessionChanged.subscriptionOptions(undefined, {
      onData: () => loadSessionThenConfig()
    })
  )
  useSubscription(
    trpc.app.floatingAgent.onCollapseChanged.subscriptionOptions(undefined, {
      onData: ({ collapsed: next }) => {
        setCollapsed(next)
        // Hide at once on collapse; on expand the delayed reveal below shows it.
        if (next) setRevealed(false)
      }
    })
  )
  useSubscription(
    trpc.app.floatingAgent.onState.subscriptionOptions(undefined, {
      onData: (s) => applyFloatingState(s)
    })
  )

  useEffect(() => {
    if (collapsed) return
    const timer = setTimeout(() => setRevealed(true), REVEAL_AFTER_EXPAND_MS)
    return () => clearTimeout(timer)
  }, [collapsed])

  const toggleCollapse = (): void => {
    void client.app.floatingAgent.toggleCollapse.mutate().catch(ignoreHostRefusal)
  }
  const resetSize = (): void => {
    void client.app.floatingAgent.resetSize.mutate().catch(ignoreHostRefusal)
  }
  const reattach = (): void => {
    void client.app.floatingAgent.reattach.mutate().catch(ignoreHostRefusal)
  }
  const canClose = detachMode === 'manual'

  if (collapsed) {
    if (style === 'icon')
      return <FloatingGlobalAgentPanelCollapsedIcon state={agentState} onExpand={toggleCollapse} />
    return (
      <FloatingGlobalAgentPanelCollapsed
        state={agentState}
        onExpand={toggleCollapse}
        onResetSize={resetSize}
        onClose={reattach}
        showClose={canClose}
        showReset={hasCustomSize}
      />
    )
  }

  const hubId = shown?.hubId ?? defaultHubId
  const terminalShown = shown !== null && revealed

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden rounded-lg border border-border bg-surface-1 text-foreground">
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border pl-2.5 pr-1.5 [-webkit-app-region:drag]">
        <span className="truncate text-xs font-medium text-muted-foreground">Global Agent</span>
        <div className="ml-auto flex items-center gap-0.5 [-webkit-app-region:no-drag]">
          {hasCustomSize && (
            <FloatingPanelIconButton
              label="Reset size and position"
              hint="Reset size & position"
              onPress={resetSize}
            >
              <RotateCcw className="size-3" />
            </FloatingPanelIconButton>
          )}
          <FloatingPanelIconButton label="Minimize" hint="Minimize" onPress={toggleCollapse}>
            <span className="text-xs leading-none">—</span>
          </FloatingPanelIconButton>
          {canClose && (
            <FloatingPanelIconButton
              label="Close"
              hint="Close (reattach to sidebar)"
              onPress={reattach}
              danger
            >
              <X className="size-3" />
            </FloatingPanelIconButton>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {terminalShown && shown ? (
          <div className="h-full animate-in fade-in duration-200">
            <HubScope hubId={hubId} fallback={<GlobalAgentHubUnavailable hubId={hubId} />}>
              <Terminal
                key={shown.sessionId}
                sessionId={shown.sessionId}
                cwd={shown.cwd}
                mode={shown.mode as AgentId}
                isActive
              />
            </HubScope>
          </div>
        ) : (
          <div className="h-full bg-black" />
        )}
      </div>
    </div>
  )
}

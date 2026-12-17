import React, { useState, useEffect, useRef } from 'react'
import { useTRPCClient } from '../trpc'
import type { Task } from '@slayzone/task-contracts'
import {
  devServerUrlFromRestore,
  lastDevServerUrl
} from '@slayzone/terminal/client/restored-scrollback'

export interface UseDevServerDetectionParams {
  task: Task | null
  /** Whether the browser panel is currently visible. */
  browserVisible: boolean
  settingsRevision: number
  subscribeDevServer: (sessionId: string, cb: (url: string) => void) => () => void
  getMainSessionId: (id: string) => string
}

export interface UseDevServerDetectionResult {
  detectedDevUrl: string | null
  setDetectedDevUrl: React.Dispatch<React.SetStateAction<string | null>>
  /** Mirrors browser-panel visibility; read by openDevServerInBrowser to decide tab append vs replace. */
  browserOpenRef: React.RefObject<boolean>
  /** Set by the parent to the openDevServerInBrowser callback used for auto-open. */
  devServerAutoOpenCallbackRef: React.RefObject<((url: string) => void) | null>
  /** Per-task toast dismissal flag; parent flips it to true when the toast is dismissed. */
  devUrlToastDismissedRef: React.RefObject<boolean>
}

/**
 * Detects dev-server URLs from the main terminal session and surfaces them via a toast
 * (or auto-opens the browser panel, per settings). Owns the dismissal/auto-open refs that
 * the parent reads/writes.
 */
export function useDevServerDetection({
  task,
  browserVisible,
  settingsRevision,
  subscribeDevServer,
  getMainSessionId
}: UseDevServerDetectionParams): UseDevServerDetectionResult {
  const trpcClient = useTRPCClient()
  const [detectedDevUrl, setDetectedDevUrl] = useState<string | null>(null)
  const devUrlDismissedRef = useRef<Set<string>>(new Set())
  const devServerToastEnabledRef = useRef(true)
  const devServerAutoOpenRef = useRef(false)
  const devServerAutoOpenCallbackRef = useRef<((url: string) => void) | null>(null)
  const devUrlToastDismissedRef = useRef<boolean>(!!task?.dev_url_toast_dismissed)
  const taskId = task?.id
  useEffect(() => {
    devUrlToastDismissedRef.current = !!task?.dev_url_toast_dismissed
  }, [taskId, task?.dev_url_toast_dismissed])
  useEffect(() => {
    devUrlDismissedRef.current.clear()
  }, [taskId])
  // A detected URL belongs to its task: cleared while rendering the new task, not in an
  // effect (react-hooks/set-state-in-effect).
  const [urlTaskId, setUrlTaskId] = useState(taskId)
  if (urlTaskId !== taskId) {
    setUrlTaskId(taskId)
    setDetectedDevUrl(null)
  }
  const browserOpenRef = useRef(browserVisible)
  useEffect(() => {
    browserOpenRef.current = browserVisible
  }, [browserVisible])
  // No toast while the browser panel is visible: cleared while rendering. Nothing sets a
  // URL while the panel is visible (handleUrl checks browserOpenRef), so this fires on the
  // render that opens the panel, or right after a URL that landed before browserOpenRef
  // caught up.
  if (browserVisible && detectedDevUrl !== null) setDetectedDevUrl(null)

  // Load dev server settings (re-read on settingsRevision change)
  useEffect(() => {
    Promise.all([
      trpcClient.settings.get.query({ key: 'dev_server_toast_enabled' }),
      trpcClient.settings.get.query({ key: 'dev_server_auto_open_browser' })
    ]).then(([toast, autoOpen]) => {
      devServerToastEnabledRef.current = toast !== '0'
      devServerAutoOpenRef.current = autoOpen === '1'
    })
  }, [settingsRevision, trpcClient])

  useEffect(() => {
    if (!taskId) return
    const sid = getMainSessionId(taskId)

    const handleUrl = (url: string) => {
      if (browserOpenRef.current || devUrlDismissedRef.current.has(url)) return
      if (devUrlToastDismissedRef.current) return
      devUrlDismissedRef.current.add(url)
      if (devServerAutoOpenRef.current) {
        devServerAutoOpenCallbackRef.current?.(url)
      } else if (devServerToastEnabledRef.current) {
        setDetectedDevUrl(url)
      }
    }

    // Subscribe first, then look at what was printed before (avoids a URL emitted
    // between the read and the subscribe). The main terminal's restore read the whole
    // scrollback already (restored-scrollback.ts); read it here only when none did.
    const unsub = subscribeDevServer(sid, handleUrl)
    let disposed = false
    void devServerUrlFromRestore(sid)
      .then(
        (restored) =>
          restored ??
          trpcClient.pty.getBuffer
            .query({ sessionId: sid })
            .then((buf) => (buf ? { url: lastDevServerUrl(buf) } : null))
      )
      .then((found) => {
        if (disposed || !found?.url || browserOpenRef.current) return
        handleUrl(found.url)
      })
      // Unreadable (e.g. its computer offline): later URLs still arrive live.
      .catch(() => undefined)

    return () => {
      disposed = true
      unsub()
    }
  }, [taskId, subscribeDevServer, getMainSessionId, trpcClient])

  return {
    detectedDevUrl,
    setDetectedDevUrl,
    browserOpenRef,
    devServerAutoOpenCallbackRef,
    devUrlToastDismissedRef
  }
}

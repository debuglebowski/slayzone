import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { useTabStore } from '@slayzone/tabs-state'
import { toast, useStableCallback } from '@slayzone/ui'
import type {
  BrowserExtensionAction,
  BrowserExtensionEntry,
  BrowserExtensionKey,
  BrowserExtensionAnchor
} from '../shared'
import { getBrowserHost, useBrowserHostEvent } from './browser-host'

const queryKey = ['browser-host', 'extensions.catalog'] as const
const EMPTY: BrowserExtensionEntry[] = []
export const extensionPin = (key: BrowserExtensionKey) => 'extension:' + key

export function useBrowserExtensionCatalog() {
  const client = useQueryClient()
  const host = getBrowserHost()
  const query = useQuery({
    queryKey,
    queryFn: () => host?.call('extensions.catalog') ?? Promise.resolve(EMPTY),
    enabled: !!host,
    retry: false,
    refetchOnMount: 'always'
  })
  const entries = query.data ?? EMPTY
  const loaded = useTabStore((s) => s.isLoaded)
  useEffect(() => {
    useTabStore
      .getState()
      .offerBrowserExtensionPins(
        entries.filter((item) => item.version).map((item) => extensionPin(item.key))
      )
  }, [entries, loaded])

  useBrowserHostEvent('extensions-changed', () => {
    void client.invalidateQueries({ queryKey, refetchType: 'active' }, { cancelRefetch: false })
  })
  const [busy, setBusy] = useState<BrowserExtensionKey | null>(null)
  const pending = useRef(false)
  const run = useStableCallback(
    async (
      key: BrowserExtensionKey,
      action: BrowserExtensionAction,
      viewId: string | null = null,
      anchor: BrowserExtensionAnchor = { x: 0, y: 0 }
    ) => {
      if (!host || pending.current) return
      pending.current = true
      setBusy(key)
      const execute = async () => {
        const result = await host.call('extensions.run', key, action, viewId, anchor)
        if (action === 'open') return result
        await client.invalidateQueries({ queryKey })
        if (action === 'update') {
          const version = client
            .getQueryData<BrowserExtensionEntry[]>(queryKey)
            ?.find((item) => item.key === key)?.version
          if (version) toast.success(`Up to date · ${version}`)
        }
        return undefined
      }
      return execute()
        .catch((reason: unknown) => {
          toast.error(reason instanceof Error ? reason.message : String(reason))
        })
        .finally(() => {
          pending.current = false
          setBusy(null)
        })
    }
  )
  return { entries, busy, run, loading: query.isLoading, error: query.error, retry: query.refetch }
}

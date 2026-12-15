import { useEffect, useRef, useState } from 'react'
import { toast, useStableCallback } from '@slayzone/ui'
import type { OnePasswordAction, OnePasswordStatus } from '../shared'
import { getBrowserHost, useBrowserHostEvent } from './browser-host'

export function useBrowserOnePassword() {
  const [status, setStatus] = useState<OnePasswordStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  useBrowserHostEvent('one-password-status', setStatus)
  useEffect(() => {
    const host = getBrowserHost()
    if (!host) return
    let active = true
    void host.call('onePassword.status').then(
      (next) => {
        if (active) setStatus(next)
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [])

  const run = useStableCallback(
    (action: OnePasswordAction, viewId: string | null, button: HTMLButtonElement): void => {
      const host = getBrowserHost()
      if (!host || pending.current) return
      const { right, bottom } = button.getBoundingClientRect()
      pending.current = true
      setBusy(true)
      void host
        .call('onePassword.run', action, viewId, { x: right, y: bottom })
        .then(setStatus, (reason: unknown) =>
          toast.error(reason instanceof Error ? reason.message : String(reason))
        )
        .finally(() => {
          pending.current = false
          setBusy(false)
        })
    }
  )

  return { status, busy, run }
}

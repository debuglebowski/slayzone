/**
 * Push notifications for the signed-in app (`push-controller.ts`): registers the phone
 * with every signed-in hub (and again when the token changes), opens the task a tapped
 * notification names, and keeps the banner off while that task is on screen. The demo
 * hub (served inside the app) is never registered.
 *
 * `useSignOutHub` is the sign-out every screen uses: it tells the hub to stop first
 * (best effort, a few seconds at most), then signs out.
 */
import { usePathname, useRouter } from 'expo-router'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react'
import { useHubFeeds } from '../hub-connections'
import type { HubSession } from '../hub-session'
import { useHubSessions } from '../hub-sessions'
import { useStableCallback } from '../chat/useStableCallback'
import { createPushController, type PushHub } from './push-controller'
import { expoPushDevice, type PushNative } from './push-device'

const UNREGISTER_WAIT_MS = 3000

const SignOutContext = createContext<((hubId: string) => void) | null>(null)

/** Sign out of a hub, unregistering this phone there first. */
export function useSignOutHub(): (hubId: string) => void {
  const signOut = useContext(SignOutContext)
  const fallback = useHubSessions().signOut
  return signOut ?? fallback
}

export function PushProvider({
  device = expoPushDevice,
  children
}: {
  device?: PushNative
  children: ReactNode
}) {
  const { sessions = [], signOut } = useHubSessions()
  const { clientFor } = useHubFeeds()
  const router = useRouter()
  const pathname = usePathname()
  const controller = useMemo(() => createPushController(device), [device])

  const real = sessions.filter((s) => s.inProcess === undefined)
  const pushHub = (session: HubSession): PushHub | null => {
    let client: ReturnType<typeof clientFor>
    try {
      client = clientFor(session.entry.id)
    } catch {
      return null
    }
    return {
      hubId: session.entry.id,
      hubRef: session.entry.label,
      register: (input) => client.push.register.mutate(input),
      unregister: (input) => client.push.unregister.mutate(input)
    }
  }
  const hubs = (): PushHub[] => real.flatMap((s) => pushHub(s) ?? [])
  const sync = useStableCallback(() => void controller.sync(hubs()))
  const hubKey = real.map((s) => s.entry.id).join('\n')

  // Every signed-in hub, again when one is added.
  useEffect(() => {
    if (hubKey) sync()
  }, [hubKey, sync])

  useEffect(
    () =>
      device.onTokenChange(() => {
        controller.tokenChanged()
        sync()
      }),
    [device, controller, sync]
  )

  const openTapped = useStableCallback((data: unknown) => {
    const link = controller.linkOf(
      data,
      real.map((s) => s.entry.label)
    )
    if (link) router.navigate(link as never)
  })
  useEffect(() => device.onTap(openTapped), [device, openTapped])

  const pathnameRef = useRef(pathname)
  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])
  useEffect(() => {
    device.setForegroundFilter((data) => controller.showWhileOpen(data, pathnameRef.current))
  }, [device, controller])

  const signOutHub = useStableCallback((hubId: string) => {
    const session = real.find((s) => s.entry.id === hubId)
    const hub = session ? pushHub(session) : null
    if (!hub) {
      signOut(hubId)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    void Promise.race([
      controller.unregister(hub),
      new Promise((resolve) => {
        timer = setTimeout(resolve, UNREGISTER_WAIT_MS)
      })
    ]).then(() => {
      clearTimeout(timer)
      signOut(hubId)
    })
  })

  return <SignOutContext.Provider value={signOutHub}>{children}</SignOutContext.Provider>
}

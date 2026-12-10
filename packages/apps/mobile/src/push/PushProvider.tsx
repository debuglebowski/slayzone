/**
 * Push notifications for the signed-in app (`push-controller.ts`): registers the phone
 * with every signed-in hub (again when the token changes, and with a hub that refused
 * it whenever the app comes back to the foreground), opens the task a tapped
 * notification names, and keeps the banner off while that task is on screen. The demo
 * hub (served inside the app) is never registered.
 *
 * The tray follows Needs you, as the hub's pushes do: whenever a hub's board changes, a
 * notification whose task left Needs you (`taskNeedsYouVerdict`: acknowledged, its
 * agent working again, the blocker answered, snoozed, archived, gone — not merely
 * opened) or whose hub was signed out of is dropped, the summary rewritten, and the
 * badge set to the tasks left (`tray.ts`). Its open asks come from `PhoneViewsProvider`
 * above it (`useOpenAskKeys`).
 *
 * `useSignOutHub` is the sign-out every screen uses: it tells the hub to stop first
 * (best effort, a few seconds at most), then signs out.
 */
import { usePathname, useRouter } from 'expo-router'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react'
import { AppState } from 'react-native'
import { taskNeedsYouVerdict } from '../agents/hub-agents'
import { useHubFeeds } from '../hub-connections'
import type { HubSession } from '../hub-session'
import { useHubSessions } from '../hub-sessions'
import { useStableCallback } from '../chat/useStableCallback'
import { useOpenAskKeys } from '../views/open-asks'
import { createPushController, type PushHub } from './push-controller'
import { expoPushDevice, type PushNative } from './push-device'
import { planTray, type TrayKeep } from './tray'

const UNREGISTER_WAIT_MS = 3000

const SignOutContext = createContext<((hubId: string) => void) | null>(null)

/** What Settings → Notifications needs from push: the phone, and a fresh registration. */
export interface PushSettingsValue {
  device: PushNative
  /** Register with every signed-in hub (after the user allowed notifications). */
  resync: () => void
}

const PushSettingsContext = createContext<PushSettingsValue | null>(null)

export function usePushSettings(): PushSettingsValue {
  const value = useContext(PushSettingsContext)
  if (!value) throw new Error('usePushSettings must be used within PushProvider')
  return value
}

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
  const { clientFor, feeds } = useHubFeeds()
  const router = useRouter()
  const pathname = usePathname()
  const controller = useMemo(() => createPushController(device), [device])
  const openAsks = useOpenAskKeys()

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
  // And whenever the app comes back: a hub that refused before (push switched off
  // there, offline, older) may take it now. Hubs already registered are skipped.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync()
    })
    return () => sub.remove()
  }, [sync])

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

  // The tray against the boards, one pass at a time (a pass that arrives while one
  // runs is folded into one more).
  const keep: TrayKeep = (t) => {
    const session = real.find((r) => r.entry.label === t.hubRef)
    if (!session) return false
    const feed = feeds.find((f) => f.hub.id === session.entry.id)
    const board = feed?.board.data
    if (!feed || !board || !feed.agents.loaded) return 'unknown'
    const task = board.tasks.find((row) => row.id === t.taskId)
    if (!task) return false
    // Kept while it stands in Needs you, or is held there (its agent not live yet).
    return taskNeedsYouVerdict(feed, task, openAsks) !== 'out'
  }
  const tidying = useRef<{ running: boolean; again: boolean }>({ running: false, again: false })
  // One pass, with the boards as they are when it runs (a stable callback).
  const tidyOnce = useStableCallback(
    (): Promise<void> =>
      device
        .presented()
        .then((presented) => device.apply(planTray(presented, keep)))
        .catch(() => undefined)
  )
  // One pass at a time; a change meanwhile runs one more after it.
  const tidy = useStableCallback((): void => {
    const state = tidying.current
    if (state.running) {
      state.again = true
      return
    }
    state.running = true
    const run = (): Promise<void> =>
      tidyOnce().then(() => {
        if (!state.again) {
          state.running = false
          return
        }
        state.again = false
        return run()
      })
    void run()
  })
  // Every board change (and the first load) re-reads the tray.
  useEffect(() => {
    tidy()
  }, [feeds, tidy])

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

  const settings = useMemo<PushSettingsValue>(() => ({ device, resync: sync }), [device, sync])
  return (
    <PushSettingsContext.Provider value={settings}>
      <SignOutContext.Provider value={signOutHub}>{children}</SignOutContext.Provider>
    </PushSettingsContext.Provider>
  )
}

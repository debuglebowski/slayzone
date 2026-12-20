/**
 * Push notifications for the signed-in app (`push-controller.ts`): registers the phone
 * with every signed-in hub that takes push (again when the token changes; a hub that
 * refused is asked again only when its answer may have changed — the app back from the
 * background, the hub reconnected, the user turning notifications on), opens the task a tapped
 * notification names, and keeps the banner off while that task is on screen. The demo
 * hub (served inside the app) is never registered.
 *
 * The tray follows Needs you, as the hub's pushes do: whenever a hub's board changes, a
 * notification whose task left Needs you (`taskNeedsYouVerdict`: out of the user's
 * Needs you rules — Back to Todo —, its agent working again, the blocker answered,
 * snoozed, blocked, archived, gone — not merely opened) or whose hub was signed out of
 * is dropped, the summary rewritten, and the badge set to the tasks left (`tray.ts`).
 *
 * `useSignOutHub` is the sign-out every screen uses: it tells the hub to stop first
 * (best effort, a few seconds at most), then signs out.
 */
import { usePathname, useRouter } from 'expo-router'
import { hubPermitsPush } from '@slayzone/transport/client'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react'
import { AppState } from 'react-native'
import { taskNeedsYouVerdict } from '../agents/hub-agents'
import { useHubFeeds } from '../hub-connections'
import type { HubSession } from '../hub-session'
import { useHubSessions } from '../hub-sessions'
import { useStableCallback } from '../chat/useStableCallback'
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
      pushAllowed: () => hubPermitsPush(client as unknown as Parameters<typeof hubPermitsPush>[0]),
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
  // And whenever the app comes back: a hub that was offline may be reached now. One
  // that refused (push switched off there, older) is asked again only after the app was
  // in the background — not for a dialog or Control Center (inactive), which iOS can
  // flip many times a second. Hubs already registered are skipped.
  const appState = useRef(AppState.currentState)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const was = appState.current
      appState.current = state
      if (state !== 'active') return
      if (was === 'background') controller.forgetRefusals()
      sync()
    })
    return () => sub.remove()
  }, [controller, sync])

  // A hub whose socket (re)opens may have changed its mind (restarted with push on, or
  // upgraded): ask it again. Also retries a hub that was offline at the first sync.
  const openKey = feeds
    .filter((f) => f.connection?.status === 'open')
    .map((f) => f.hub.id)
    .join('\n')
  const openBefore = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const open = new Set(openKey ? openKey.split('\n') : [])
    const reopened = [...open].filter((id) => !openBefore.current.has(id))
    openBefore.current = open
    if (reopened.length === 0) return
    for (const id of reopened) controller.forgetRefusals(id)
    sync()
  }, [openKey, controller, sync])

  // A new token (`onTokenChange` never fires for the one already read): every hub gets it.
  useEffect(() => device.onTokenChange(sync), [device, sync])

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
    return taskNeedsYouVerdict(feed, task) !== 'out'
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

  // The user turned notifications on: every hub is asked again, refused or not.
  const resync = useStableCallback(() => {
    controller.forgetRefusals()
    sync()
  })
  const settings = useMemo<PushSettingsValue>(() => ({ device, resync }), [device, resync])
  return (
    <PushSettingsContext.Provider value={settings}>
      <SignOutContext.Provider value={signOutHub}>{children}</SignOutContext.Provider>
    </PushSettingsContext.Provider>
  )
}

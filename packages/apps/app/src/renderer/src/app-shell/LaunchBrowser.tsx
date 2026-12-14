import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ChevronDown, Globe, RotateCw, X } from 'lucide-react'
import {
  getBrowserHost,
  normalizeUrl,
  useBrowserHostEvent,
  useLaunchBrowserView
} from '@slayzone/task-browser/client'
import type {
  BrowserTabsState,
  OnePasswordAction,
  OnePasswordStatus
} from '@slayzone/task-browser/shared'
import { useClientHostEvent } from '@slayzone/transport/client'
import { cn } from '@slayzone/ui'
import { isBrowserLaunchUrl } from '../../../shared/launch-browser'

const toolbarClass =
  'window-drag-region flex h-10 shrink-0 items-center gap-2 border-b border-border bg-surface-1 pl-20 pr-3'
const buttonClass =
  'window-no-drag inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-2 text-xs text-foreground hover:bg-accent disabled:opacity-40'

const LaunchBrowserContext = createContext<{
  showing: boolean
  openUrl: (url: string) => void
} | null>(null)

export function useLaunchBrowser() {
  return useContext(LaunchBrowserContext)
}

export function LaunchAddressField({
  url = '',
  onNavigate
}: {
  url?: string
  onNavigate: (url: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)

  return (
    <form
      className="window-no-drag min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault()
        const input = (draft ?? url).trim()
        if (!input) return
        const target = /^https?:\/\//i.test(input) ? input : normalizeUrl(input)
        if (!isBrowserLaunchUrl(target)) {
          setInvalid(true)
          return
        }
        onNavigate(target)
        setDraft(null)
        setInvalid(false)
      }}
    >
      <input
        aria-label="Search or enter URL"
        aria-invalid={invalid}
        title={invalid ? 'Enter a valid HTTP or HTTPS address' : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search or enter URL"
        className="h-7 w-full rounded-md border border-input bg-input px-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-ring aria-invalid:border-destructive"
        value={draft ?? url}
        onChange={(event) => {
          setDraft(event.currentTarget.value)
          setInvalid(false)
        }}
        onFocus={(event) => event.currentTarget.select()}
      />
    </form>
  )
}

function LaunchBrowserPage({
  id,
  url,
  visible,
  tabStrip,
  renderOnePassword,
  onWorkspace,
  onOpenLink,
  onSelect,
  onClose
}: {
  id: string
  url: string
  visible: boolean
  tabStrip: ReactNode
  renderOnePassword: (viewId: string | null) => ReactNode
  onWorkspace: () => void
  onOpenLink: (url: string, background: boolean) => void
  onSelect: () => void
  onClose: () => void
}) {
  const { viewId, state, actions, placeholderRef } = useLaunchBrowserView(id, url, visible)
  const pendingNavigation = useRef<string | null>(null)
  useEffect(() => {
    if (!viewId || !pendingNavigation.current) return
    actions.navigate(pendingNavigation.current)
    pendingNavigation.current = null
  }, [actions, viewId])

  useBrowserHostEvent(
    'launch-event',
    (event) => {
      if (event.viewId !== viewId) return
      switch (event.type) {
        case 'new-tab-request':
          if (typeof event.url === 'string' && isBrowserLaunchUrl(event.url)) {
            onOpenLink(event.url, event.background === true)
          }
          break
        case 'select-tab-request':
          onSelect()
          break
        case 'close-tab-request':
          onClose()
          break
      }
    },
    !!viewId
  )

  return (
    <section
      aria-label="Browser"
      hidden={!visible}
      className={cn('absolute inset-0 flex-col bg-background', visible && 'flex')}
    >
      <div className={toolbarClass}>
        <button className={buttonClass} type="button" onClick={onWorkspace}>
          Workspace
        </button>
        <button
          className={buttonClass}
          type="button"
          aria-label="Back"
          disabled={!state.canGoBack}
          onClick={actions.goBack}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          className={buttonClass}
          type="button"
          aria-label="Forward"
          disabled={!state.canGoForward}
          onClick={actions.goForward}
        >
          <ArrowRight size={15} />
        </button>
        <button
          className={buttonClass}
          type="button"
          aria-label="Reload"
          disabled={!viewId}
          onClick={() => actions.reload()}
        >
          <RotateCw size={14} />
        </button>
        <LaunchAddressField
          url={state.url || url}
          onNavigate={(target) => {
            if (viewId) actions.navigate(target)
            else pendingNavigation.current = target
          }}
        />
        {renderOnePassword(viewId)}
      </div>
      {tabStrip}
      {state.error && (
        <div role="alert" className="border-b border-border px-3 py-2 text-sm text-destructive">
          Could not load page. {state.error.description}
        </div>
      )}
      <div ref={placeholderRef} className="min-h-0 flex-1" aria-busy={state.isLoading} />
    </section>
  )
}

export function LaunchBrowser({ children }: { children?: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient())
  const [tabs, setTabs] = useState<BrowserTabsState>({ tabs: [], activeTabId: null })
  const [browserOpen, setBrowserOpen] = useState(false)
  const [onePassword, setOnePassword] = useState<OnePasswordStatus | null>(null)
  const [onePasswordBusy, setOnePasswordBusy] = useState(false)
  const [onePasswordError, setOnePasswordError] = useState('')

  const openUrls = useCallback((urls: string[], background = false) => {
    const newTabs = urls.map((url) => ({ id: crypto.randomUUID(), url, title: new URL(url).host }))
    const newest = newTabs.at(-1)
    if (!newest) return
    setTabs((current) => ({
      tabs: [...current.tabs, ...newTabs],
      activeTabId: background && current.activeTabId ? current.activeTabId : newest.id
    }))
    if (!background) setBrowserOpen(true)
  }, [])

  useEffect(() => {
    const host = getBrowserHost()
    if (!host) return
    const takeUrls = () => {
      void host
        .call('launch.takeUrls')
        .then((urls) => openUrls(urls))
        .catch((error: unknown) =>
          console.warn('[launch browser] Could not read pending URLs:', error)
        )
    }
    const unsubscribe = host.on('launch-urls-available', takeUrls)
    takeUrls()
    let active = true
    void host.call('launch.onePasswordStatus').then(
      (status) => {
        if (active) setOnePassword(status)
      },
      () => undefined
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [openUrls])

  useClientHostEvent('open-task', ({ background }) => {
    if (!background) setBrowserOpen(false)
  })
  useClientHostEvent('go-home', () => setBrowserOpen(false))

  const showing = browserOpen && tabs.activeTabId !== null
  const openUrl = useCallback((url: string) => openUrls([url]), [openUrls])
  const selectTab = (id: string) => {
    setTabs((state) => (state.activeTabId === id ? state : { ...state, activeTabId: id }))
  }
  const closeTab = (id: string) => {
    setTabs((state) => {
      const remaining = state.tabs.filter((entry) => entry.id !== id)
      return {
        tabs: remaining,
        activeTabId: state.activeTabId === id ? (remaining.at(-1)?.id ?? null) : state.activeTabId
      }
    })
  }
  async function runOnePassword(action: OnePasswordAction, viewId: string | null, anchorY: number) {
    const host = getBrowserHost()
    if (!host || onePasswordBusy) return
    setOnePasswordBusy(true)
    setOnePasswordError('')
    try {
      setOnePassword(await host.call('launch.onePassword', action, viewId, anchorY))
    } catch (error) {
      setOnePasswordError(error instanceof Error ? error.message : String(error))
    } finally {
      setOnePasswordBusy(false)
    }
  }

  function renderOnePassword(viewId: string | null) {
    if (!onePassword) return null
    return (
      <div className="window-no-drag flex shrink-0 items-center">
        {onePasswordError && (
          <span
            role="alert"
            title={onePasswordError}
            className="max-w-40 truncate px-1 text-xs text-destructive"
          >
            {onePasswordError}
          </span>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={onePasswordBusy}
          onClick={(event) =>
            void runOnePassword(
              onePassword.version ? 'open' : 'install',
              viewId,
              event.currentTarget.getBoundingClientRect().bottom
            )
          }
        >
          {onePasswordBusy ? 'Working…' : onePassword.version ? 'Open 1Password' : 'Install 1Password'}
        </button>
        {onePassword.version && (
          <button
            type="button"
            className={buttonClass}
            aria-label="Manage 1Password"
            disabled={onePasswordBusy}
            onClick={() => void runOnePassword('manage', viewId, 0)}
          >
            <ChevronDown size={13} />
          </button>
        )}
      </div>
    )
  }

  const tabStrip = tabs.tabs.length > 1 && (
    <div
      aria-label="Browser tabs"
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-surface-1 p-1"
    >
      {tabs.tabs.map((tab) => (
        <div
          key={tab.id}
          className={cn('flex rounded', tab.id === tabs.activeTabId && 'bg-tab-active')}
        >
          <button
            type="button"
            className={buttonClass}
            aria-pressed={tab.id === tabs.activeTabId}
            onClick={() => selectTab(tab.id)}
          >
            {tab.title}
          </button>
          <button
            type="button"
            className={buttonClass}
            aria-label={`Close ${tab.title} tab`}
            onClick={() => closeTab(tab.id)}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  )

  return (
    <div className="fixed inset-0 overflow-hidden">
      {!showing && (
        <div className={toolbarClass}>
          {tabs.activeTabId && (
            <button
              type="button"
              className={buttonClass}
              aria-label="Show browser"
              onClick={() => setBrowserOpen(true)}
            >
              <Globe size={16} />
            </button>
          )}
          <LaunchAddressField onNavigate={openUrl} />
          {renderOnePassword(null)}
        </div>
      )}
      {/* Keep task panes mounted and sized while moving their native views out of the way. */}
      <div
        className={cn(
          'absolute inset-x-0 bottom-0 top-10',
          showing && 'invisible -translate-x-[20000px]'
        )}
        inert={showing}
      >
        <LaunchBrowserContext value={{ showing, openUrl }}>{children}</LaunchBrowserContext>
      </div>
      <QueryClientProvider client={queryClient}>
        {tabs.tabs.map((tab) => (
          <LaunchBrowserPage
            key={tab.id}
            id={tab.id}
            url={tab.url}
            visible={showing && tab.id === tabs.activeTabId}
            tabStrip={tab.id === tabs.activeTabId ? tabStrip : null}
            renderOnePassword={renderOnePassword}
            onWorkspace={() => setBrowserOpen(false)}
            onOpenLink={(url, background) => openUrls([url], background)}
            onSelect={() => selectTab(tab.id)}
            onClose={() => closeTab(tab.id)}
          />
        ))}
      </QueryClientProvider>
    </div>
  )
}

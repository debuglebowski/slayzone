import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronDown, KeyRound, RotateCw, X } from 'lucide-react'
import { cn, IconButton, Input } from '@slayzone/ui'
import {
  isPrivateBrowserUrl,
  type BrowserTabsState,
  type OnePasswordAction,
  type OnePasswordStatus
} from '../shared'
import { getBrowserHost, useBrowserHostEvent } from './browser-host'
import { normalizeUrl } from './BrowserPanel.utils'
import { useLaunchBrowserView } from './useLaunchBrowserView'

export interface PrivateSignInHandle {
  focusAddressBar: () => void
  reload: () => void
}

interface PrivateSignInBrowserProps {
  url: string
  shown: boolean
  isActive: boolean
  isResizing?: boolean
  onClose: () => void
}

function privateTab(url: string) {
  return { id: crypto.randomUUID(), url, title: new URL(url).host }
}

const PrivateSignInPage = forwardRef<
  PrivateSignInHandle,
  {
    tabId: string
    url: string
    shown: boolean
    visible: boolean
    isResizing?: boolean
    onePassword: OnePasswordStatus | null
    busy: boolean
    error: string
    onAction: (action: OnePasswordAction, viewId: string | null, button: HTMLButtonElement) => void
    onOpenLink: (url: string, background: boolean) => void
    onSelect: () => void
    onCloseTab: () => void
    onCloseSignIn: () => void
  }
>(function PrivateSignInPage(
  {
    tabId,
    url,
    shown,
    visible,
    isResizing,
    onePassword,
    busy,
    error,
    onAction,
    onOpenLink,
    onSelect,
    onCloseTab,
    onCloseSignIn
  },
  ref
) {
  const { viewId, state, actions, placeholderRef } = useLaunchBrowserView(
    tabId,
    url,
    visible,
    isResizing
  )
  const addressRef = useRef<HTMLInputElement>(null)
  const pendingNavigation = useRef<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)

  useImperativeHandle(
    ref,
    () => ({
      focusAddressBar: () => {
        addressRef.current?.focus()
        addressRef.current?.select()
      },
      reload: actions.reload
    }),
    [actions.reload]
  )

  useEffect(() => {
    if (!viewId || !pendingNavigation.current) return
    actions.navigate(pendingNavigation.current)
    pendingNavigation.current = null
  }, [actions, viewId])

  useBrowserHostEvent(
    'launch-event',
    (event) => {
      if (event.viewId !== viewId) return
      if (event.type === 'select-tab-request') onSelect()
      if (event.type === 'close-tab-request') onCloseTab()
      if (
        event.type === 'new-tab-request' &&
        typeof event.url === 'string' &&
        isPrivateBrowserUrl(event.url)
      ) {
        onOpenLink(event.url, event.background === true)
      }
    },
    !!viewId
  )

  const currentUrl = state.url || url
  return (
    <div hidden={!shown} className={cn('min-h-0 flex-1 flex-col', shown && 'flex')}>
      <div className="relative flex shrink-0 items-center gap-1 border-b p-2">
        <IconButton
          title="Back"
          aria-label="Back"
          variant="ghost"
          size="icon-sm"
          disabled={!state.canGoBack}
          onClick={actions.goBack}
        >
          <ArrowLeft className="size-4" />
        </IconButton>
        <IconButton
          title="Forward"
          aria-label="Forward"
          variant="ghost"
          size="icon-sm"
          disabled={!state.canGoForward}
          onClick={actions.goForward}
        >
          <ArrowRight className="size-4" />
        </IconButton>
        <IconButton
          title="Reload"
          aria-label="Reload"
          variant="ghost"
          size="icon-sm"
          disabled={!viewId}
          onClick={actions.reload}
        >
          <RotateCw className="size-4" />
        </IconButton>
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault()
            const input = (draft ?? currentUrl).trim()
            if (!input) return
            const target = /^https?:\/\//i.test(input) ? input : normalizeUrl(input)
            if (!isPrivateBrowserUrl(target)) {
              setInvalid(true)
              return
            }
            if (viewId) actions.navigate(target)
            else pendingNavigation.current = target
            setDraft(null)
            setInvalid(false)
          }}
        >
          <Input
            ref={addressRef}
            aria-label="Private browser address"
            aria-invalid={invalid}
            title={invalid ? 'Enter a valid HTTP or HTTPS address' : undefined}
            autoComplete="off"
            spellCheck={false}
            className="h-7 w-full min-w-0 text-sm"
            value={draft ?? currentUrl}
            onChange={(event) => {
              setDraft(event.currentTarget.value)
              setInvalid(false)
            }}
            onFocus={(event) => event.currentTarget.select()}
          />
        </form>
        {onePassword && (
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs hover:bg-accent disabled:opacity-40"
              disabled={busy || (!!onePassword.version && !viewId)}
              onClick={(event) =>
                onAction(onePassword.version ? 'open' : 'install', viewId, event.currentTarget)
              }
            >
              <KeyRound className="size-3.5" />
              {busy ? 'Working…' : onePassword.version ? 'Open 1Password' : 'Install 1Password'}
            </button>
            {onePassword.version && (
              <IconButton
                title="Manage 1Password"
                aria-label="Manage 1Password"
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={(event) => onAction('manage', viewId, event.currentTarget)}
              >
                <ChevronDown className="size-3.5" />
              </IconButton>
            )}
          </div>
        )}
        <IconButton
          title="Close private sign-in"
          aria-label="Close private sign-in"
          variant="ghost"
          size="icon-sm"
          onClick={onCloseSignIn}
        >
          <X className="size-4" />
        </IconButton>
      </div>
      {(error || state.error) && (
        <div role="alert" className="shrink-0 border-b px-3 py-2 text-sm text-destructive">
          {error || state.error?.description}
        </div>
      )}
      <div ref={placeholderRef} className="min-h-0 flex-1" aria-busy={state.isLoading} />
    </div>
  )
})

/** Private views are local to this panel. They never enter the task's tab state or relay. */
export const PrivateSignInBrowser = forwardRef<PrivateSignInHandle, PrivateSignInBrowserProps>(
  function PrivateSignInBrowser({ url, shown, isActive, isResizing, onClose }, ref) {
    const [tabs, setTabs] = useState<BrowserTabsState>(() => {
      const tab = privateTab(url)
      return { tabs: [tab], activeTabId: tab.id }
    })
    const [onePassword, setOnePassword] = useState<OnePasswordStatus | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
      const host = getBrowserHost()
      if (!host) return
      let active = true
      void host.call('launch.onePasswordStatus').then(
        (status) => {
          if (active) setOnePassword(status)
        },
        () => {
          if (active) setError('Could not load 1Password status.')
        }
      )
      return () => {
        active = false
      }
    }, [])

    useEffect(() => {
      if (tabs.activeTabId === null) onClose()
    }, [tabs.activeTabId, onClose])

    function openLink(target: string, background: boolean) {
      const tab = privateTab(target)
      setTabs((current) => ({
        tabs: [...current.tabs, tab],
        activeTabId: background ? current.activeTabId : tab.id
      }))
    }

    function selectTab(id: string) {
      setTabs((current) => ({ ...current, activeTabId: id }))
    }

    function closeTab(id: string) {
      setTabs((current) => {
        const remaining = current.tabs.filter((entry) => entry.id !== id)
        return {
          tabs: remaining,
          activeTabId:
            current.activeTabId === id ? (remaining.at(-1)?.id ?? null) : current.activeTabId
        }
      })
    }

    function runOnePassword(
      action: OnePasswordAction,
      viewId: string | null,
      button: HTMLButtonElement
    ) {
      const host = getBrowserHost()
      if (!host || busy) return
      const { right, bottom } = button.getBoundingClientRect()
      setBusy(true)
      setError('')
      void host
        .call('launch.onePassword', action, viewId, { x: right, y: bottom })
        .then(setOnePassword, (reason: unknown) =>
          setError(reason instanceof Error ? reason.message : String(reason))
        )
        .finally(() => setBusy(false))
    }

    return (
      <section
        aria-label="Private sign-in"
        hidden={!shown}
        className={cn('min-h-0 flex-1 flex-col', shown && 'flex')}
      >
        {tabs.tabs.length > 1 && (
          <div
            aria-label="Private tabs"
            className="flex shrink-0 gap-1 overflow-x-auto border-b bg-surface-1 p-1"
          >
            {tabs.tabs.map((tab) => (
              <div
                key={tab.id}
                className={cn('flex rounded', tab.id === tabs.activeTabId && 'bg-tab-active')}
              >
                <button
                  type="button"
                  className="px-2 text-xs"
                  aria-pressed={tab.id === tabs.activeTabId}
                  onClick={() => selectTab(tab.id)}
                >
                  {tab.title}
                </button>
                <IconButton
                  aria-label={`Close ${tab.title} private tab`}
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => closeTab(tab.id)}
                >
                  <X className="size-3" />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        {tabs.tabs.map((tab) => {
          const selected = tab.id === tabs.activeTabId
          return (
            <PrivateSignInPage
              key={tab.id}
              ref={selected ? ref : null}
              tabId={tab.id}
              url={tab.url}
              shown={shown && selected}
              visible={shown && selected && isActive}
              isResizing={isResizing}
              onePassword={onePassword}
              busy={busy}
              error={error}
              onAction={runOnePassword}
              onOpenLink={openLink}
              onSelect={() => selectTab(tab.id)}
              onCloseTab={() => closeTab(tab.id)}
              onCloseSignIn={onClose}
            />
          )
        })}
      </section>
    )
  }
)

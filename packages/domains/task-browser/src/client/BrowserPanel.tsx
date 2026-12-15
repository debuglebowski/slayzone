import {
  useState,
  useRef,
  useEffect,
  useEffectEvent,
  useCallback,
  forwardRef,
  useImperativeHandle,
  useInsertionEffect,
  createRef
} from 'react'
import { callBrowserHost, getBrowserHost, useBrowserHostEvent } from './browser-host'
import { BrowserRelayHostContext, useBrowserRelayHost } from './useBrowserRelayHost'
import { browserViewKeeper } from './browser-view-keeper'
import { useTrack } from '@slayzone/telemetry/client'
import { KeyRound, Mail } from 'lucide-react'
import { useHubIsLocal } from './useHubIsLocal'
import { extensionPin, useBrowserExtensionCatalog } from './useBrowserExtensionCatalog'
import {
  cn,
  matchesShortcut,
  useShortcutStore,
  useShortcutAction,
  useShortcutDisplay,
  useStableCallback
} from '@slayzone/ui'
import { useAppearance } from '@slayzone/ui'
import { type BrowserTabPlaceholderHandle, type BrowserTabView } from './BrowserTabPlaceholder'
import type { BrowserViewState } from './useBrowserView'
import type { BrowserTab, BrowserTabsState, BrowserExtensionKey } from '../shared'
import { MultiDeviceGrid } from './MultiDeviceGrid'
import { EXTENSIONS_MANAGER_ENABLED } from './BrowserPanel.constants'
import { generateTabId, normalizeUrl } from './BrowserPanel.utils'
import type { BrowserPanelHandle, BrowserPanelProps } from './BrowserPanel.types'
import { BrowserTabBar } from './BrowserTabBar'
import { BrowserToolbar } from './BrowserToolbar'
import { focusAddressBar, useBrowserMenuItems, type BrowserMenuItem } from './browser-menu'
import { rememberSiteZoom, sameZoomSite, siteZoom } from './site-zoom'
import { BrowserMultiDeviceToolbar } from './BrowserMultiDeviceToolbar'
import { BrowserViewport } from './BrowserViewport'
import { ExtensionsManagerView, useBrowserExtensions } from './BrowserExtensionsManager'
import { useBrowserTabs } from './useBrowserTabs'
import { useBrowserMultiDevice } from './useBrowserMultiDevice'
import { useBrowserPickElement } from './useBrowserPickElement'
import { useBrowserFind } from './useBrowserFind'
import { useBrowserTheme } from './useBrowserTheme'
import { useBrowserLock } from './useBrowserLock'
import { useBrowserImportUrls } from './useBrowserImportUrls'

export type { BrowserPanelHandle } from './BrowserPanel.types'

/**
 * Which browser panel shows each live view (viewId → panel), across every mounted
 * BrowserPanel. A task may have several browser panels (instances): a tab request
 * from main (a link opened in a new tab, an extension's tab) goes to the panel whose
 * view sent it; one from a view no browser panel shows (a web panel's) goes to the
 * task's primary browser panel.
 */
const viewOwners = new Map<string, symbol>()

export const BrowserPanel = forwardRef<BrowserPanelHandle, BrowserPanelProps>(function BrowserPanel(
  {
    className,
    tabs,
    onTabsChange,
    onRequestHide,
    taskId,
    projectId,
    isResizing,
    isActive,
    onElementSnippet,
    onScreenshot,
    canUseDomPicker = true,
    primaryInstance = true
  }: BrowserPanelProps,
  ref
) {
  const hasBrowserHost = getBrowserHost() !== null
  const localHub = useHubIsLocal()
  const catalog = useBrowserExtensionCatalog()
  const relayHost = useBrowserRelayHost(taskId, primaryInstance)
  const [ownerKey] = useState(() => Symbol('browser-panel'))
  const { browserDefaultUrl, browserDefaultZoom, browserDeviceDefaults } = useAppearance()
  const elementPickerShortcut = useShortcutDisplay('browser-element-picker')
  const { track } = useTrack()
  const urlInputRef = useRef<HTMLInputElement>(null)
  const [devToolsOpen, setDevToolsOpen] = useState(false)
  const [captureShortcuts, setCaptureShortcuts] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Per-tab view refs — each BrowserTabPlaceholder exposes its viewId/state/actions
  const tabRefsRef = useRef<Map<string, React.RefObject<BrowserTabPlaceholderHandle | null>>>(
    new Map()
  )
  const getTabRef = useCallback((tabId: string) => {
    let existing = tabRefsRef.current.get(tabId)
    if (!existing) {
      existing = createRef<BrowserTabPlaceholderHandle>()
      tabRefsRef.current.set(tabId, existing)
    }
    return existing
  }, [])

  // Active tab's state (updated via onStateChange callback from placeholder)
  const [activeViewState, setActiveViewState] = useState<BrowserViewState>({
    url: '',
    title: '',
    favicon: '',
    canGoBack: false,
    canGoForward: false,
    isLoading: false,
    error: null,
    domReady: false,
    hasLoadedRealPage: false
  })
  const [hiddenByOverlay, setHiddenByOverlay] = useState(false)

  // Reset view state when active tab changes so stale hasLoadedRealPage doesn't leak
  useEffect(() => {
    if (!tabs.activeTabId) return
    const handle = tabRefsRef.current.get(tabs.activeTabId)?.current
    if (handle) {
      setActiveViewState(handle.state)
    } else {
      setActiveViewState({
        url: '',
        title: '',
        favicon: '',
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        error: null,
        domReady: false,
        hasLoadedRealPage: false
      })
    }
  }, [tabs.activeTabId])

  // Per-tab viewId/actions, reported by each mounted BrowserTabPlaceholder
  // (null on unmount). Render reads this state, never the imperative handles:
  // a render-time ref read would be frozen by React Compiler memoization.
  const [tabViews, setTabViews] = useState<Record<string, BrowserTabView>>({})
  const handleTabViewChange = useCallback((tabId: string, view: BrowserTabView | null) => {
    setTabViews((prev) => {
      const cur = prev[tabId]
      if (!view) {
        if (!cur) return prev
        const next = { ...prev }
        delete next[tabId]
        return next
      }
      if (cur && cur.viewId === view.viewId && cur.actions === view.actions) return prev
      return { ...prev, [tabId]: view }
    })
  }, [])

  // Claim this panel's views so main's tab requests from them come here (viewOwners).
  useEffect(() => {
    const ids = Object.values(tabViews).flatMap((v) => (v.viewId ? [v.viewId] : []))
    for (const id of ids) viewOwners.set(id, ownerKey)
    return () => {
      for (const id of ids) if (viewOwners.get(id) === ownerKey) viewOwners.delete(id)
    }
  }, [tabViews, ownerKey])

  // Convenience accessors for active tab
  const activeView = tabs.activeTabId ? tabViews[tabs.activeTabId] : undefined
  const activeActions = activeView?.actions
  const activeViewId = activeView?.viewId ?? null
  const canGoBack = activeViewState.canGoBack
  const canGoForward = activeViewState.canGoForward
  const isLoading = activeViewState.isLoading
  const loadError = activeViewState.error
  const webviewReady = activeViewState.domReady

  const activeTab = tabs.tabs.find((t) => t.id === tabs.activeTabId) || null

  // Reset an editable draft before painting a different page or tab.
  const [inputUrl, setInputUrl] = useState(activeTab?.url ?? '')
  const [draftSource, setDraftSource] = useState({ id: activeTab?.id, url: activeTab?.url })
  if (draftSource.id !== activeTab?.id || draftSource.url !== activeTab?.url) {
    setDraftSource({ id: activeTab?.id, url: activeTab?.url })
    setInputUrl(activeTab?.url ?? '')
  }

  const updateActiveTab = useCallback(
    (patch: Partial<BrowserTab>) => {
      if (!tabs.activeTabId) return
      onTabsChange({
        ...tabs,
        tabs: tabs.tabs.map((t) => (t.id === tabs.activeTabId ? { ...t, ...patch } : t))
      })
    },
    [tabs, onTabsChange]
  )

  // Refs for stable event handler closures (avoids tearing down listeners on every tabs change).
  // Written every commit (no deps), before any effect or handler reads them.
  const tabsRef = useRef(tabs)
  const onTabsChangeRef = useRef(onTabsChange)
  useInsertionEffect(() => {
    tabsRef.current = tabs
    onTabsChangeRef.current = onTabsChange
  })

  // Eagerly update tabsRef + notify parent. Prevents stale-ref races when
  // multiple webview events (did-navigate, page-title-updated, page-favicon-updated)
  // fire in the same React batch before a re-render can refresh the ref.
  const commitTabsUpdate = useCallback((next: BrowserTabsState) => {
    tabsRef.current = next
    onTabsChangeRef.current(next)
  }, [])
  /** The latest tabs, as every write through commitTabsUpdate leaves them. */
  const latestTabs = useCallback(() => tabsRef.current, [])

  // --- Concern-grouped hooks ---
  const {
    extensionsManagerOpen,
    setExtensionsManagerOpen,
    extensions,
    browserExtensions,
    extensionsLoading,
    extensionsError,
    refreshExtensions,
    handleToggleExtensionsManager,
    handleActivateExtension,
    handleImportExtension,
    handleLoadExtension,
    handleRemoveExtension
  } = useBrowserExtensions()

  const {
    multiDeviceMode,
    multiDeviceConfig,
    multiDeviceLayout,
    reloadTrigger,
    forceReloadTrigger,
    setReloadTrigger,
    setForceReloadTrigger,
    toggleMultiDevice,
    setMultiDeviceLayout,
    toggleSlot,
    setPreset
  } = useBrowserMultiDevice({ activeTab, updateActiveTab, browserDeviceDefaults })

  const {
    createNewTab,
    closeTab,
    switchToTab,
    renameTab,
    tabSensors,
    handleTabDragEnd,
    switchToNextTab,
    switchToPrevTab
  } = useBrowserTabs({ tabs, onTabsChange, onRequestHide, browserDefaultUrl })

  const { cycleTheme } = useBrowserTheme({ activeTab, updateActiveTab })

  const { activeLocked, toggleActiveLock } = useBrowserLock({
    taskId,
    tabs,
    latestTabs,
    commitTabs: commitTabsUpdate,
    activeTab
  })

  const { isPickingElement, pickError, handlePickElement } = useBrowserPickElement({
    activeActions,
    extensionsManagerOpen,
    canUseDomPicker,
    multiDeviceMode,
    onElementSnippet
  })

  const {
    findMode,
    findText,
    findResult,
    findInputRef,
    closeFindMode,
    findNext,
    handleFindTextChange
  } = useBrowserFind({
    activeViewId,
    multiDeviceMode,
    extensionsManagerOpen,
    activeTabId: tabs.activeTabId,
    containerRef
  })

  const { otherTaskUrls, importDropdownOpen, setImportDropdownOpen } = useBrowserImportUrls({
    taskId,
    projectId
  })

  // Mirror the active tab id to this device's tab registry and the hub relay, so CLI
  // calls without an explicit --tab flag default to whichever tab the user is viewing.
  // Per-tab webContents registration is owned by BrowserTabPlaceholder.
  useEffect(() => {
    if (!taskId) return
    callBrowserHost('tabs.setActive', taskId, tabs.activeTabId)
    relayHost.setActiveTab(tabs.activeTabId)
    // The active tab once no panel shows the task (the keeper's relay answers then).
    if (primaryInstance) browserViewKeeper.setActiveTab(taskId, tabs.activeTabId)
  }, [taskId, tabs.activeTabId, relayHost, primaryInstance])

  // Sync keyboard passthrough to this device's browser host.
  useEffect(() => {
    if (!activeViewId) return
    callBrowserHost('view.setKeyboardPassthrough', activeViewId, captureShortcuts)
  }, [activeViewId, captureShortcuts])

  // Each tab's view visibility (incl. on tab switch) has exactly one writer:
  // useBrowserViewBounds, from its `visible` prop (active tab, extensions manager
  // closed) plus loading/error/resize/overlay. A second writer here would show a
  // view the hook keeps hidden, and the hook would never correct it.

  // Sync active view state to tab data (url, title, favicon). An Effect Event:
  // each sync runs only when its view field changes, reading the active tab and
  // commit fn as of then.
  const patchActiveTab = useEffectEvent((patch: Partial<BrowserTab>): void => {
    if (!tabs.activeTabId) return
    const t = tabsRef.current
    if (patch.url !== undefined) {
      const activeTabData = t.tabs.find((tab) => tab.id === t.activeTabId)
      if (!activeTabData || patch.url === activeTabData.url) return
    }
    commitTabsUpdate({
      ...t,
      tabs: t.tabs.map((tab) => (tab.id === t.activeTabId ? { ...tab, ...patch } : tab))
    })
  })

  useEffect(() => {
    if (activeViewState.url) patchActiveTab({ url: activeViewState.url })
  }, [activeViewState.url])

  useEffect(() => {
    if (activeViewState.title) patchActiveTab({ title: activeViewState.title })
  }, [activeViewState.title])

  useEffect(() => {
    if (activeViewState.favicon) patchActiveTab({ favicon: activeViewState.favicon })
  }, [activeViewState.favicon])

  // Tab requests from main: new-tab-request (Cmd+Click / middle-click on links, and
  // Chrome extensions' chrome.tabs.create — those carry the tabId main waits on),
  // select-tab-request / close-tab-request (chrome.tabs.update / chrome.tabs.remove).
  const handleNewTabRequest = (raw: unknown): void => {
    const event = raw as {
      type: string
      viewId?: string
      taskId?: string
      url?: string
      background?: boolean
      tabId?: string
      /** Opened from an isolated tab: the new tab is isolated too. */
      isolated?: boolean
    }
    if (event.taskId !== taskId) return
    // Another browser panel of the task handles requests for its own tabs and views.
    if (event.type === 'select-tab-request' || event.type === 'close-tab-request') {
      if (!tabsRef.current.tabs.some((t) => t.id === event.tabId)) return
    } else {
      const owner = event.viewId ? viewOwners.get(event.viewId) : undefined
      if (owner ? owner !== ownerKey : !primaryInstance) return
    }
    if (event.type === 'select-tab-request' && event.tabId) {
      switchToTab(event.tabId)
      return
    }
    if (event.type === 'close-tab-request' && event.tabId) {
      closeTab(event.tabId)
      return
    }
    if (event.type !== 'new-tab-request') return
    const tabUrl = event.url as string
    const isolated = event.isolated === true
    if (event.background) {
      const newTab: BrowserTab = {
        id: generateTabId(),
        url: tabUrl,
        title: tabUrl,
        ...(isolated ? { isolated: true } : {})
      }
      const t = tabsRef.current
      commitTabsUpdate({ tabs: [...t.tabs, newTab], activeTabId: t.activeTabId })
    } else {
      createNewTab(tabUrl, event.tabId, { isolated })
    }
  }
  useBrowserHostEvent('event', handleNewTabRequest, !!taskId)

  // The page's zoom, apart from the app's UI zoom: the site's remembered zoom, else the
  // browser default (Settings). Set from the ⋯ Zoom row / toolbar stepper, or by the
  // wheel in the page (main zooms it and reports `zoom-changed`).
  useEffect(() => {
    if (!activeActions || !webviewReady) return
    activeActions.setZoom(siteZoom(activeViewState.url, browserDefaultZoom) / 100)
  }, [browserDefaultZoom, activeActions, activeViewState.url, webviewReady])
  // The last zoom set on this panel; a different site shows its own remembered zoom.
  const [lastZoom, setLastZoom] = useState<{ url: string; pct: number } | null>(null)
  const zoomPct =
    lastZoom && sameZoomSite(lastZoom.url, activeViewState.url)
      ? lastZoom.pct
      : siteZoom(activeViewState.url, browserDefaultZoom)
  const setZoomPct = (pct: number): void => {
    const url = activeViewState.url
    activeActions?.setZoom(pct / 100)
    rememberSiteZoom(url, pct, browserDefaultZoom)
    setLastZoom({ url, pct })
  }
  useBrowserHostEvent('event', (raw: unknown) => {
    const e = raw as { type: string; viewId?: string; zoomPct?: unknown; url?: unknown }
    if (e.type !== 'zoom-changed' || e.viewId !== activeViewId) return
    if (typeof e.zoomPct !== 'number' || typeof e.url !== 'string') return
    rememberSiteZoom(e.url, e.zoomPct, browserDefaultZoom)
    setLastZoom({ url: e.url, pct: e.zoomPct })
  })

  // Forward Cmd+Arrow to webpage via scope-aware shortcut system.
  // Only fires when browser scope is active (panel or WebContentsView focused).
  useShortcutAction(
    'browser-scroll-top',
    () => {
      if (!activeViewId) return false // decline — let event propagate
      callBrowserHost('view.sendInputEvent', activeViewId, {
        type: 'keyDown',
        keyCode: 'Up',
        modifiers: ['meta']
      })
      return undefined
    },
    { targetRef: containerRef }
  )
  useShortcutAction(
    'browser-scroll-bottom',
    () => {
      if (!activeViewId) return false
      callBrowserHost('view.sendInputEvent', activeViewId, {
        type: 'keyDown',
        keyCode: 'Down',
        modifiers: ['meta']
      })
      return undefined
    },
    { targetRef: containerRef }
  )

  // With page passthrough on, keep tab controls working in the panel's own
  // chrome. A handled key must not also run the enclosing task's command.
  const handleToolbarShortcut = (event: React.KeyboardEvent) => {
    if (!captureShortcuts || event.defaultPrevented) return
    const { getKeys, isRecording } = useShortcutStore.getState()
    if (isRecording) return
    const matches = (id: string) => matchesShortcut(event.nativeEvent, getKeys(id))
    if (matches('browser-new-tab')) {
      createNewTab()
      requestAnimationFrame(() => focusAddressBar(urlInputRef))
    } else if (matches('close-tab') && tabs.activeTabId) closeTab(tabs.activeTabId)
    else if (matches('next-tab')) switchToNextTab()
    else if (matches('prev-tab')) switchToPrevTab()
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const handleNavigate = () => {
    if (extensionsManagerOpen || !inputUrl.trim()) return

    const url = normalizeUrl(inputUrl)

    if (multiDeviceMode) {
      setInputUrl(url)
      updateActiveTab({ url })
      return
    }

    // Read ref at call time — activeActions from render may be stale if the
    // child's useImperativeHandle updated after the parent's last render.
    const activeTabId = tabs.activeTabId
    const handle = activeTabId ? (tabRefsRef.current.get(activeTabId)?.current ?? null) : null
    if (!handle?.actions) return
    handle.actions.navigate(url)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleNavigate()
  }

  const toggleDevTools = useCallback(() => {
    if (multiDeviceMode || !webviewReady || !activeViewId) {
      return
    }
    track('browser_devtools_toggled')

    const host = getBrowserHost()
    if (!host) return
    void (async () => {
      try {
        const isOpen = await host.call('view.isDevToolsOpen', activeViewId)
        if (isOpen) {
          await host.call('view.closeDevTools', activeViewId)
          setDevToolsOpen(false)
        } else {
          await host.call('view.openDevTools', activeViewId, 'bottom')
          setDevToolsOpen(true)
        }
      } catch {
        // DevTools toggle failed silently
      }
    })()
  }, [multiDeviceMode, webviewReady, activeViewId, track])

  const toggleCaptureShortcuts = useCallback(() => {
    setCaptureShortcuts((prev) => !prev)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      focus: () => containerRef.current?.focus(),
      pickElement: () => {
        handlePickElement()
      },
      reload: () => {
        activeActions?.reload()
      },
      focusUrlBar: () => {
        if (findMode) closeFindMode()
        focusAddressBar(urlInputRef)
      },
      getActiveViewId: () => activeViewId,
      newTab: (url?: string) => createNewTab(url)
    }),
    [handlePickElement, activeActions, findMode, closeFindMode, activeViewId, createNewTab]
  )

  const baseItems = useBrowserMenuItems({
    canGoBack,
    canGoForward,
    isLoading,
    extensionsManagerOpen,
    multiDeviceMode,
    activeActions,
    setReloadTrigger,
    setForceReloadTrigger,
    urlInputRef,
    inputUrl,
    setInputUrl,
    handleKeyDown,
    activeTab,
    taskId,
    importDropdownOpen,
    setImportDropdownOpen,
    otherTaskUrls,
    updateActiveTab,
    toggleMultiDevice,
    canUseDomPicker,
    webviewReady,
    isPickingElement,
    handlePickElement,
    elementPickerShortcut,
    onScreenshot,
    activeViewId,
    devToolsOpen,
    toggleDevTools,
    cycleTheme,
    captureShortcuts,
    toggleCaptureShortcuts,
    handleToggleExtensionsManager,
    zoomPct,
    setZoomPct
  })

  // Read the latest panel after IPC. Never navigate a different tab if the
  // user switched tasks or changed tabs while the extension was opening.
  const openExtensionPage = useStableCallback((source: string, url: string, reload = false) => {
    if (
      !containerRef.current ||
      source !== activeViewId ||
      isActive === false ||
      !localHub ||
      activeTab?.isolated ||
      activeLocked ||
      multiDeviceMode ||
      extensionsManagerOpen
    )
      return
    const origin = new URL(url).origin
    const matches = (tab: BrowserTab) =>
      !tab.isolated && !tab.locked && URL.canParse(tab.url) && new URL(tab.url).origin === origin
    if (activeTab && matches(activeTab)) {
      if (reload) activeActions?.reload()
      activeActions?.focus()
      return
    }
    const existing = tabs.tabs.find(matches)
    if (existing) {
      switchToTab(existing.id)
      if (reload) tabViews[existing.id]?.actions.reload()
    } else if (activeTab?.url === 'about:blank' && activeActions) activeActions.navigate(url)
    else createNewTab(url)
  })

  const menuItems = [...baseItems]
  const passwordKeys = useShortcutDisplay('browser-open-1password')
  const mailKeys = useShortcutDisplay('browser-open-superhuman')
  if (localHub && !activeTab?.isolated && !multiDeviceMode && !extensionsManagerOpen) {
    for (const entry of catalog.entries) {
      if (!entry.version) continue
      const shortcut = entry.key === '1password' ? passwordKeys : mailKeys
      menuItems.push({
        id: extensionPin(entry.key),
        section: 'extensions',
        label: entry.name,
        icon: entry.key === '1password' ? KeyRound : Mail,
        image: entry.icon,
        ariaLabel: 'Open ' + entry.name,
        shortcut,
        tooltip: shortcut ? entry.name + ' · ' + shortcut : entry.name,
        disabled: !!catalog.busy || !activeViewId || activeLocked,
        onActivate: (anchor) => {
          if (!activeViewId) return
          void catalog.run(entry.key, 'open', activeViewId, anchor).then((result) => {
            if (result) openExtensionPage(activeViewId, result.launchUrl, result.reload)
          })
        }
      })
    }
  }

  useExtensionShortcut('1password', menuItems, containerRef)
  useExtensionShortcut('superhuman', menuItems, containerRef)

  if (!hasBrowserHost) {
    return (
      <div
        data-browser-panel="true"
        className={cn(
          'flex items-center justify-center p-6 text-center text-sm text-muted-foreground',
          className
        )}
      >
        The browser panel runs in the SlayZone desktop app.
      </div>
    )
  }

  return (
    <BrowserRelayHostContext.Provider value={relayHost}>
      <div
        ref={containerRef}
        data-browser-panel="true"
        data-picker-active={isPickingElement ? 'true' : 'false'}
        className={cn(
          'flex flex-col rounded-lg transition-shadow',
          isPickingElement && 'ring-2 ring-amber-500/70',
          className
        )}
        tabIndex={-1}
        onKeyDown={handleToolbarShortcut}
        // Working in the panel's own chrome makes this client the one `slay browser`
        // reaches (input inside a web view arrives as the host's `engaged`).
        onPointerDownCapture={relayHost.noteUse}
        onKeyDownCapture={relayHost.noteUse}
      >
        <BrowserTabBar
          tabs={tabs}
          isPickingElement={isPickingElement}
          tabSensors={tabSensors}
          onDragEnd={handleTabDragEnd}
          onSwitch={switchToTab}
          onClose={closeTab}
          onRename={renameTab}
          onNewTab={() => createNewTab()}
          menuItems={menuItems}
        />

        <BrowserToolbar
          activeLocked={activeLocked}
          findMode={findMode}
          activeViewUrl={activeViewState.url}
          activeTab={activeTab}
          toggleActiveLock={toggleActiveLock}
          findInputRef={findInputRef}
          findText={findText}
          handleFindTextChange={handleFindTextChange}
          findNext={findNext}
          closeFindMode={closeFindMode}
          findResult={findResult}
          items={menuItems}
          lockDisabled={extensionsManagerOpen}
        />

        {pickError && !multiDeviceMode && !extensionsManagerOpen && (
          <div
            className="shrink-0 px-2 py-1.5 border-b text-xs text-destructive bg-destructive/5 truncate"
            title={pickError}
          >
            Element picker error: {pickError}
          </div>
        )}

        {/* Responsive toolbar */}
        {multiDeviceMode && !extensionsManagerOpen && (
          <BrowserMultiDeviceToolbar
            multiDeviceConfig={multiDeviceConfig}
            multiDeviceLayout={multiDeviceLayout}
            onToggleSlot={toggleSlot}
            onSetLayout={setMultiDeviceLayout}
          />
        )}

        {/* Webview / Multi-device */}
        {EXTENSIONS_MANAGER_ENABLED && extensionsManagerOpen ? (
          <ExtensionsManagerView
            extensions={extensions}
            browserExtensions={browserExtensions}
            isLoading={extensionsLoading}
            error={extensionsError}
            onRefresh={() => {
              void refreshExtensions()
            }}
            onClose={() => setExtensionsManagerOpen(false)}
            onActivate={handleActivateExtension}
            onRemove={(extensionId) => {
              void handleRemoveExtension(extensionId)
            }}
            onImport={(path, name) => {
              void handleImportExtension(path, name)
            }}
            onLoadUnpacked={() => {
              void handleLoadExtension()
            }}
          />
        ) : multiDeviceMode ? (
          <MultiDeviceGrid
            config={multiDeviceConfig}
            layout={multiDeviceLayout}
            url={activeTab?.url || 'about:blank'}
            isolated={!!activeTab?.isolated}
            isResizing={isResizing}
            reloadTrigger={reloadTrigger}
            forceReloadTrigger={forceReloadTrigger}
            onPresetChange={setPreset}
          />
        ) : (
          <BrowserViewport
            tabs={tabs}
            taskId={taskId}
            getTabRef={getTabRef}
            extensionsManagerOpen={extensionsManagerOpen}
            loadError={loadError}
            hasLoadedRealPage={activeViewState.hasLoadedRealPage}
            isActive={isActive}
            isResizing={isResizing}
            isPickingElement={isPickingElement}
            hiddenByOverlay={hiddenByOverlay}
            activeActions={activeActions}
            setActiveViewState={setActiveViewState}
            setHiddenByOverlay={setHiddenByOverlay}
            onTabViewChange={handleTabViewChange}
          />
        )}
      </div>
    </BrowserRelayHostContext.Provider>
  )
})

function useExtensionShortcut(
  key: BrowserExtensionKey,
  items: BrowserMenuItem[],
  targetRef: React.RefObject<HTMLDivElement | null>
) {
  const item = items.find((item) => item.id === extensionPin(key))
  useShortcutAction(
    'browser-open-' + key,
    () => {
      if (!item?.onActivate || item.disabled) return false
      const container = targetRef.current
      const target =
        container?.querySelector(`[data-browser-toolbar-pin="${item.id}"] button`) ??
        container?.querySelector('[aria-label="Panel menu"]')
      const bounds = target?.getBoundingClientRect()
      item.onActivate({ x: bounds?.right ?? 0, y: bounds?.bottom ?? 0 })
      return true
    },
    { targetRef, enabled: !!item && !item.disabled, ignoreRepeat: true }
  )
}

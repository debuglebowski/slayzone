import { Fragment, type ComponentType, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  Camera,
  Check,
  Crosshair,
  Globe,
  Import,
  Keyboard,
  LayoutGrid,
  Moon,
  PaintbrushVertical,
  Puzzle,
  RotateCw,
  Sun,
  Unlock,
  X,
  ZoomIn
} from 'lucide-react'
import { useTrack } from '@slayzone/telemetry/client'
import { useTabStore } from '@slayzone/tabs-state'
import { DEFAULT_ZOOM_PCT, stepZoom, ZOOM_STEPS } from '@slayzone/task-contracts'
import {
  ContextMenuItem,
  ContextMenuShortcut,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  HorizontalSortable,
  IconButton,
  Input,
  PinToggle,
  PinnedButtonMenu,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  ZoomStepper,
  cn,
  formatKeysForDisplay,
  useHorizontalSortableItem,
  useShortcutDisplay,
  withShortcut
} from '@slayzone/ui'
import type { BrowserTab } from '../shared'
import type { TaskUrlEntry } from './BrowserPanel.types'
import type { BrowserTabPlaceholderHandle } from './BrowserTabPlaceholder'
import { EXTENSIONS_MANAGER_ENABLED } from './BrowserPanel.constants'

/** The ⋯ menu's groups, in order: navigation, appearance, page tools and extensions. */
const SECTIONS = ['navigate', 'view', 'tools', 'extensions'] as const
export type BrowserMenuSection = (typeof SECTIONS)[number]

/**
 * The browser panel's items: every one is a row of the panel's ⋯ menu, and a pinned
 * one (`browserToolbarPins`, one list for every browser panel) also shows on the
 * toolbar, in pin order, reordered by dragging. The address bar (`url`) is one of them.
 */
export interface BrowserMenuItem {
  /** Stable: persisted in `browserToolbarPins`. */
  id: string
  /** The ⋯ menu's group it is listed in. */
  section: BrowserMenuSection
  label: string
  icon: ComponentType<{ className?: string }>
  /** Optional packaged PNG. The component icon is the fallback. */
  image?: string
  onActivate?: (anchor: { x: number; y: number }) => void
  /** Default true. */
  pinnable?: boolean
  onSelect?: () => void
  disabled?: boolean
  /** Leave the menu open after selecting (a toggle whose state shows in the row). */
  keepOpen?: boolean
  /** A toggle's state: a check in the menu, the button's `activeClassName` on the toolbar. */
  checked?: boolean
  shortcut?: string | null
  /** The toolbar button's tooltip; default `label`. */
  tooltip?: ReactNode
  /** The toolbar button's accessible name; default `label`. */
  ariaLabel?: string
  testId?: string
  /** The toolbar button's look while on (`checked`). */
  activeClassName?: string
  /** Rows of the pinned button's right-click menu, above Unpin. */
  contextItems?: ReactNode
  /** The item draws its own toolbar part (address bar, zoom, import). */
  toolbar?: () => ReactNode
  /** The item draws its own menu row; it places its own `BrowserPinToggle`. */
  menuRow?: () => ReactNode
  /** The toolbar part takes the free width and never starts a drag itself. */
  grows?: boolean
}

/**
 * Focus the address bar, pinning it first if it isn't on the toolbar. Focus waits a
 * tick: for the bar to mount, and for a closing menu to hand focus back first.
 */
export function focusAddressBar(ref: React.RefObject<HTMLInputElement | null>): void {
  const st = useTabStore.getState()
  if (!st.browserToolbarPins.includes('url')) st.toggleBrowserToolbarPin('url')
  const input = ref.current
  if (input) {
    input.focus()
    input.select()
  }
  setTimeout(() => {
    ref.current?.focus()
    ref.current?.select()
  }, 0)
}

/** A browser item's pin toggle (the ⋯ menu's fifth column). */
export function BrowserPinToggle({ id, label }: { id: string; label: string }): React.JSX.Element {
  const pinned = useTabStore((s) => s.browserToolbarPins.includes(id))
  return (
    <PinToggle
      pinned={pinned}
      onToggle={() => useTabStore.getState().toggleBrowserToolbarPin(id)}
      label={label}
      place="toolbar"
    />
  )
}

/** The page theme: follow the system, or force light or dark. */
const THEME_CHOICES = [
  { mode: 'system', label: 'System', icon: PaintbrushVertical },
  { mode: 'light', label: 'Light', icon: Sun },
  { mode: 'dark', label: 'Dark', icon: Moon }
] as const

/** The ⋯ menu's grid: icon, label, check/shortcut, chevron, pin. */
export const BROWSER_MENU_CONTENT_CLASS = 'min-w-72 grid-cols-[auto_1fr_auto_auto_auto]'

/** The browser items as ⋯ menu rows. */
export function BrowserMenuRows({ items }: { items: BrowserMenuItem[] }): ReactNode {
  return SECTIONS.map((section, i) => {
    const rows = items.filter((item) => item.section === section)
    if (rows.length === 0) return null
    return (
      <Fragment key={section}>
        {i > 0 && <DropdownMenuSeparator />}
        {rows.map((item) => (
          <BrowserMenuRow key={item.id} item={item} />
        ))}
      </Fragment>
    )
  })
}

/**
 * A disabled row dims its icon, label and hint, not its pin: what is pinned stays
 * readable, and pinning works while the item is unavailable.
 */
export const BROWSER_MENU_ROW_CLASS =
  'data-[disabled]:opacity-100 data-[disabled]:*:not-[[data-pin]]:opacity-50'

function BrowserMenuRow({ item }: { item: BrowserMenuItem }): ReactNode {
  if (item.menuRow) return item.menuRow()
  const Icon = item.icon
  return (
    <DropdownMenuItem
      data-testid={`browser-menu-${item.id}`}
      className={BROWSER_MENU_ROW_CLASS}
      disabled={item.disabled}
      onSelect={(e) => {
        if (item.keepOpen) e.preventDefault()
        if (item.onActivate) {
          const { right, bottom } = (e.currentTarget as HTMLElement).getBoundingClientRect()
          requestAnimationFrame(() => item.onActivate?.({ x: right, y: bottom }))
        } else item.onSelect?.()
      }}
    >
      {item.image ? (
        <img src={item.image} alt="" className="size-4 object-contain" />
      ) : (
        <Icon className="size-4" />
      )}
      <span>{item.label}</span>
      {item.checked ? (
        <Check className="col-start-3 size-4" />
      ) : item.shortcut ? (
        <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>
      ) : null}
      {item.pinnable !== false && <BrowserPinToggle id={item.id} label={item.label} />}
    </DropdownMenuItem>
  )
}

/** The pinned items on the toolbar, in pin order, reordered by dragging. */
export function BrowserToolbarItems({
  items,
  trailing
}: {
  items: BrowserMenuItem[]
  /** Shown after the address bar (or at the end while it isn't pinned): the lock. */
  trailing?: ReactNode
}): React.JSX.Element {
  const pins = useTabStore((s) => s.browserToolbarPins)
  const byId = new Map(items.map((i) => [i.id, i]))
  const shown = pins.filter((id) => byId.has(id))
  const urlShown = shown.includes('url')
  return (
    <>
      <HorizontalSortable
        ids={shown}
        onMove={(id, overId) => useTabStore.getState().moveBrowserToolbarPin(id, overId)}
      >
        {shown.map((id) => {
          const item = byId.get(id) as BrowserMenuItem
          return (
            <SortableToolbarItem key={id} id={id} grows={item.grows}>
              <PinnedButtonMenu
                place="toolbar"
                items={item.contextItems}
                onUnpin={() => useTabStore.getState().toggleBrowserToolbarPin(id)}
              >
                {item.toolbar ? item.toolbar() : <ToolbarButton item={item} />}
              </PinnedButtonMenu>
              {id === 'url' && trailing}
            </SortableToolbarItem>
          )
        })}
      </HorizontalSortable>
      {!urlShown && (
        <>
          <div className="flex-1" />
          {trailing}
        </>
      )}
    </>
  )
}

function SortableToolbarItem({
  id,
  grows,
  children
}: {
  id: string
  grows?: boolean
  children: ReactNode
}): React.JSX.Element {
  // Capture: a pinned button may cancel its pointerdown (a menu trigger). The address
  // bar never starts a drag (that would steal text selection); others drop around it.
  const { ref, handlers, style, isDragging } = useHorizontalSortableItem(id, {
    capture: true,
    fixed: grows
  })
  return (
    <div
      ref={ref}
      {...handlers}
      data-browser-toolbar-pin={id}
      style={style}
      className={cn(
        'flex items-center gap-1',
        grows ? 'min-w-0 flex-1' : 'shrink-0',
        isDragging && 'relative z-10 cursor-grabbing'
      )}
    >
      {children}
    </div>
  )
}

function ToolbarButton({ item }: { item: BrowserMenuItem }): React.JSX.Element {
  const Icon = item.icon
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <IconButton
            aria-label={item.ariaLabel ?? item.label}
            data-testid={item.testId}
            variant="ghost"
            size="icon-sm"
            disabled={item.disabled}
            aria-pressed={item.checked === undefined ? undefined : item.checked}
            className={cn(item.checked && item.activeClassName)}
            onClick={(event) => {
              if (item.onActivate) {
                const { right, bottom } = event.currentTarget.getBoundingClientRect()
                item.onActivate({ x: right, y: bottom })
              } else item.onSelect?.()
            }}
          >
            {item.image ? (
              <img src={item.image} alt="" className="size-4 object-contain" />
            ) : (
              <Icon className="size-4" />
            )}
          </IconButton>
        </span>
      </TooltipTrigger>
      <TooltipContent>{item.tooltip ?? item.label}</TooltipContent>
    </Tooltip>
  )
}

export interface BrowserMenuItemsArgs {
  canGoBack: boolean
  canGoForward: boolean
  isLoading: boolean
  extensionsManagerOpen: boolean
  multiDeviceMode: boolean
  activeActions: BrowserTabPlaceholderHandle['actions'] | undefined
  setReloadTrigger: React.Dispatch<React.SetStateAction<number>>
  setForceReloadTrigger: React.Dispatch<React.SetStateAction<number>>
  urlInputRef: React.RefObject<HTMLInputElement | null>
  inputUrl: string
  setInputUrl: React.Dispatch<React.SetStateAction<string>>
  handleKeyDown: (e: React.KeyboardEvent) => void
  activeTab: BrowserTab | null
  taskId?: string
  importDropdownOpen: boolean
  setImportDropdownOpen: React.Dispatch<React.SetStateAction<boolean>>
  otherTaskUrls: TaskUrlEntry[]
  updateActiveTab: (patch: Partial<BrowserTab>) => void
  toggleMultiDevice: () => void
  canUseDomPicker: boolean
  webviewReady: boolean
  isPickingElement: boolean
  handlePickElement: () => void
  elementPickerShortcut: string | null
  onScreenshot?: (viewId: string) => void
  activeViewId: string | null
  devToolsOpen: boolean
  toggleDevTools: () => void
  cycleTheme: () => void
  captureShortcuts: boolean
  toggleCaptureShortcuts: () => void
  handleToggleExtensionsManager: () => void
  /** The page's zoom, percent, and the setter that applies and remembers it. */
  zoomPct: number
  setZoomPct: (pct: number) => void
}

/** Every browser item, in ⋯ menu order. Items this panel can't offer are left out. */
export function useBrowserMenuItems(a: BrowserMenuItemsArgs): BrowserMenuItem[] {
  const { track } = useTrack()
  const focusUrlShortcut = useShortcutDisplay('browser-focus-url')
  const busy = a.extensionsManagerOpen
  const stopping = a.isLoading && !a.multiDeviceMode

  const reload = (hard: boolean) => {
    if (a.multiDeviceMode) {
      if (hard) a.setForceReloadTrigger((r) => r + 1)
      else a.setReloadTrigger((r) => r + 1)
    } else if (hard) {
      a.activeActions?.reload(true)
    } else {
      a.activeActions?.reload()
    }
  }

  const navigateTo = (url: string) => {
    a.setInputUrl(url)
    a.updateActiveTab({ url })
    if (!a.multiDeviceMode) a.activeActions?.navigate(url)
  }

  const themeMode = a.activeTab?.themeMode ?? 'system'
  const ThemeIcon = themeMode === 'dark' ? Moon : themeMode === 'light' ? Sun : PaintbrushVertical
  const themeLabel =
    themeMode === 'dark'
      ? 'Dark (forced)'
      : themeMode === 'light'
        ? 'Light (forced)'
        : 'System theme'

  const themeDisabled = busy || a.multiDeviceMode || !a.webviewReady

  const zoomDisabled = busy || a.multiDeviceMode || !a.webviewReady
  const zoomStepper = (testId: string, className?: string) => (
    <ZoomStepper
      zoom={a.zoomPct}
      onZoomOut={() => a.setZoomPct(stepZoom(a.zoomPct, -1))}
      onZoomIn={() => a.setZoomPct(stepZoom(a.zoomPct, 1))}
      onReset={() => a.setZoomPct(DEFAULT_ZOOM_PCT)}
      canZoomOut={!zoomDisabled && a.zoomPct > ZOOM_STEPS[0]}
      canZoomIn={!zoomDisabled && a.zoomPct < ZOOM_STEPS[ZOOM_STEPS.length - 1]}
      label="Page zoom"
      noun="Zoom"
      testId={testId}
      className={className}
    />
  )

  const items: BrowserMenuItem[] = [
    {
      id: 'back',
      section: 'navigate',
      label: 'Back',
      icon: ArrowLeft,
      disabled: busy || !a.canGoBack || a.multiDeviceMode,
      onSelect: () => {
        a.activeActions?.goBack()
        track('browser_navigated')
      }
    },
    {
      id: 'forward',
      section: 'navigate',
      label: 'Forward',
      icon: ArrowRight,
      disabled: busy || !a.canGoForward || a.multiDeviceMode,
      onSelect: () => {
        a.activeActions?.goForward()
        track('browser_navigated')
      }
    },
    {
      id: 'reload',
      section: 'navigate',
      label: 'Reload',
      icon: stopping ? X : RotateCw,
      ariaLabel: stopping ? 'Stop loading' : 'Reload',
      tooltip: stopping ? 'Stop loading' : 'Reload',
      shortcut: formatKeysForDisplay('mod+r'),
      disabled: busy,
      onSelect: () => {
        if (stopping) a.activeActions?.stop()
        else reload(false)
        track('browser_navigated')
      },
      toolbar: () => (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <IconButton
                aria-label={stopping ? 'Stop loading' : 'Reload'}
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={(e) => {
                  if (stopping) a.activeActions?.stop()
                  else reload(e.shiftKey)
                  track('browser_navigated')
                }}
              >
                {stopping ? <X className="size-4" /> : <RotateCw className="size-4" />}
              </IconButton>
            </span>
          </TooltipTrigger>
          <TooltipContent>{stopping ? 'Stop loading' : 'Reload'}</TooltipContent>
        </Tooltip>
      ),
      contextItems: (
        <>
          <ContextMenuItem onClick={() => reload(false)}>
            Reload
            <ContextMenuShortcut>{formatKeysForDisplay('mod+r')}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => reload(true)}>
            Hard Reload
            <ContextMenuShortcut>{formatKeysForDisplay('shift+mod+r')}</ContextMenuShortcut>
          </ContextMenuItem>
        </>
      )
    },
    {
      id: 'hard-reload',
      section: 'navigate',
      label: 'Hard reload',
      icon: RotateCw,
      pinnable: false,
      shortcut: formatKeysForDisplay('shift+mod+r'),
      disabled: busy,
      onSelect: () => {
        reload(true)
        track('browser_navigated')
      }
    },
    {
      id: 'url',
      section: 'navigate',
      label: 'Address bar',
      shortcut: focusUrlShortcut,
      icon: Globe,
      grows: true,
      onSelect: () => focusAddressBar(a.urlInputRef),
      toolbar: () => (
        <Input
          ref={a.urlInputRef}
          value={a.inputUrl}
          onChange={(e) => a.setInputUrl(e.target.value)}
          onKeyDown={a.handleKeyDown}
          placeholder="Enter URL..."
          disabled={busy}
          className="flex-1 h-7 text-sm"
        />
      )
    },
    {
      id: 'zoom',
      section: 'view',
      label: 'Zoom',
      icon: ZoomIn,
      toolbar: () => zoomStepper('browser-zoom'),
      menuRow: () => (
        <div
          data-testid="browser-menu-zoom"
          className="col-span-full grid grid-cols-subgrid items-center rounded-sm px-2 py-1 text-sm"
        >
          <ZoomIn className="size-4 text-muted-foreground" />
          <span>Zoom</span>
          <div className="col-start-3 col-span-2 justify-self-end">
            {zoomStepper('browser-menu-zoom-stepper', 'h-6')}
          </div>
          <BrowserPinToggle id="zoom" label="Zoom" />
        </div>
      )
    }
  ]

  if (a.taskId) {
    const importLabel = 'Import URL from another task'
    const urlRows =
      a.otherTaskUrls.length === 0 ? (
        <div className="col-span-full px-2 py-1.5 text-sm text-muted-foreground">
          No URLs from other project tasks
        </div>
      ) : (
        a.otherTaskUrls.map((entry, idx) => (
          <DropdownMenuItem
            key={`${entry.taskId}-${idx}`}
            onClick={() => navigateTo(entry.url)}
            className="flex flex-col items-start gap-0.5"
          >
            <span className="text-xs text-muted-foreground truncate w-full">{entry.taskTitle}</span>
            <span className="text-sm truncate w-full">{entry.url}</span>
          </DropdownMenuItem>
        ))
      )
    items.push({
      id: 'import-url',
      section: 'navigate',
      label: importLabel,
      icon: Import,
      disabled: busy,
      toolbar: () => (
        <DropdownMenu open={a.importDropdownOpen} onOpenChange={a.setImportDropdownOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    aria-label={importLabel}
                    variant="ghost"
                    size="icon-sm"
                    disabled={busy}
                  >
                    <Import className="size-4" />
                  </IconButton>
                </DropdownMenuTrigger>
              </span>
            </TooltipTrigger>
            <TooltipContent>{importLabel}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="max-h-64 w-auto max-w-[50vw] overflow-y-auto">
            {urlRows}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
      menuRow: () => (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid="browser-menu-import-url"
            className={BROWSER_MENU_ROW_CLASS}
            disabled={busy}
          >
            <Import className="size-4" />
            <span>{importLabel}</span>
            <BrowserPinToggle id="import-url" label={importLabel} />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-64 w-auto max-w-[50vw] overflow-y-auto">
            {urlRows}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )
    })
  }

  items.push(
    {
      id: 'responsive',
      section: 'view',
      label: 'Responsive preview',
      icon: LayoutGrid,
      ariaLabel: a.multiDeviceMode ? 'Exit responsive preview' : 'Responsive preview',
      tooltip: a.multiDeviceMode ? 'Exit responsive preview' : 'Responsive preview',
      checked: a.multiDeviceMode,
      activeClassName: 'text-blue-500 bg-blue-500/10',
      disabled: busy,
      onSelect: a.toggleMultiDevice
    },
    {
      id: 'pick-element',
      section: 'tools',
      label: 'Pick element',
      icon: Crosshair,
      testId: 'browser-pick-element',
      checked: a.isPickingElement,
      activeClassName: 'text-amber-600 bg-amber-500/15 hover:bg-amber-500/20',
      shortcut: a.elementPickerShortcut,
      disabled: busy || !a.canUseDomPicker || a.multiDeviceMode || !a.webviewReady,
      tooltip: !a.canUseDomPicker
        ? 'Open terminal panel to pick element'
        : a.isPickingElement
          ? 'Element picker active (click again to exit)'
          : withShortcut('Pick element', a.elementPickerShortcut),
      onSelect: a.handlePickElement
    }
  )

  if (a.onScreenshot) {
    const onScreenshot = a.onScreenshot
    items.push({
      id: 'screenshot',
      section: 'tools',
      label: 'Screenshot to terminal',
      icon: Camera,
      testId: 'browser-screenshot',
      disabled: busy || !a.activeViewId || !a.webviewReady,
      onSelect: () => {
        if (a.activeViewId) onScreenshot(a.activeViewId)
      }
    })
  }

  items.push(
    {
      id: 'devtools',
      section: 'tools',
      label: 'Chromium DevTools',
      icon: Bug,
      ariaLabel: 'Toggle Chromium DevTools',
      testId: 'browser-devtools',
      checked: a.devToolsOpen,
      activeClassName: 'text-blue-500 bg-blue-500/10',
      disabled: busy || a.multiDeviceMode || !a.webviewReady,
      tooltip: a.multiDeviceMode
        ? 'DevTools unavailable in responsive preview'
        : 'Toggle Chromium DevTools',
      onSelect: a.toggleDevTools
    },
    {
      id: 'theme',
      section: 'view',
      label: 'Page theme',
      icon: ThemeIcon,
      ariaLabel: themeLabel,
      testId: 'browser-theme-mode',
      disabled: themeDisabled,
      tooltip: a.multiDeviceMode
        ? 'Theme unavailable in responsive preview'
        : `${themeLabel} — click to cycle`,
      onSelect: a.cycleTheme,
      menuRow: () => (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            data-testid="browser-menu-theme"
            className={BROWSER_MENU_ROW_CLASS}
            disabled={themeDisabled}
          >
            <ThemeIcon className="size-4" />
            <span>Page theme</span>
            <span className="col-start-3 text-xs text-muted-foreground">
              {THEME_CHOICES.find((c) => c.mode === themeMode)?.label}
            </span>
            <BrowserPinToggle id="theme" label="Page theme" />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-40">
            <DropdownMenuRadioGroup
              value={themeMode}
              onValueChange={(v) => a.updateActiveTab({ themeMode: v as typeof themeMode })}
            >
              {THEME_CHOICES.map((c) => (
                <DropdownMenuRadioItem
                  key={c.mode}
                  value={c.mode}
                  data-testid={`browser-menu-theme-${c.mode}`}
                  onSelect={(e) => e.preventDefault()}
                >
                  <c.icon className="size-4" />
                  <span>{c.label}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ),
      toolbar: () => (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <IconButton
                aria-label={themeLabel}
                data-testid="browser-theme-mode"
                variant="ghost"
                size="icon-sm"
                disabled={busy || a.multiDeviceMode || !a.webviewReady}
                className={cn(
                  themeMode === 'dark' && 'text-blue-400 bg-blue-500/10',
                  themeMode === 'light' && 'text-amber-400 bg-amber-500/10'
                )}
                onClick={a.cycleTheme}
              >
                {themeMode === 'dark' ? (
                  <Moon className="size-4" />
                ) : themeMode === 'light' ? (
                  <Sun className="size-4" />
                ) : (
                  <PaintbrushVertical className="size-4" />
                )}
              </IconButton>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {a.multiDeviceMode
              ? 'Theme unavailable in responsive preview'
              : `${themeLabel} — click to cycle`}
          </TooltipContent>
        </Tooltip>
      )
    },
    {
      id: 'keyboard-passthrough',
      section: 'tools',
      label: 'Send shortcuts to page',
      icon: Keyboard,
      ariaLabel: 'Keyboard passthrough',
      testId: 'browser-keyboard-passthrough',
      keepOpen: true,
      checked: a.captureShortcuts,
      activeClassName: 'text-green-500 bg-green-500/10',
      disabled: busy || a.multiDeviceMode || !a.webviewReady,
      tooltip: a.captureShortcuts ? 'Webpage shortcuts enabled' : 'Webpage shortcuts disabled',
      onSelect: a.toggleCaptureShortcuts
    }
  )

  if (EXTENSIONS_MANAGER_ENABLED) {
    items.push({
      id: 'extensions',
      section: 'tools',
      label: 'Extensions',
      icon: Puzzle,
      checked: a.extensionsManagerOpen,
      activeClassName: 'text-blue-500 bg-blue-500/10',
      tooltip: a.extensionsManagerOpen ? 'Close extensions manager' : 'Extensions',
      onSelect: a.handleToggleExtensionsManager
    })
  }

  return items
}

/** The agent-lock toggle: shown once an agent has driven the tab. */
export function BrowserLockToggle({
  activeTab,
  disabled,
  onToggle
}: {
  activeTab: BrowserTab | null
  disabled: boolean
  onToggle: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn(!activeTab?.agentTouched && 'invisible pointer-events-none')}>
          <IconButton
            aria-label="Lock tab (block user input, agent unaffected)"
            data-testid="browser-agent-lock-toggle"
            data-locked="false"
            variant="ghost"
            size="icon-sm"
            disabled={disabled || !activeTab?.agentTouched}
            onClick={onToggle}
            tabIndex={activeTab?.agentTouched ? 0 : -1}
          >
            <Unlock className="size-4" />
          </IconButton>
        </span>
      </TooltipTrigger>
      <TooltipContent>Agent controlled this tab. Click to lock user input.</TooltipContent>
    </Tooltip>
  )
}

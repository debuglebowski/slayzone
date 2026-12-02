import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { PanelLeftClose } from 'lucide-react'
import { cn, Tooltip, TooltipContent, TooltipTrigger, useShortcutDisplay } from '@slayzone/ui'
import { shownSpace, useTabStore, type Space, type SpaceBlock } from '@slayzone/tabs-state'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { publishSidebarSnapshot } from './sidebar-snapshot'
import logo from '../assets/logo.svg'
import type { SidebarViewContext } from './types'
import { SpaceBlocks } from './space-blocks/SpaceBlocks'
import { useSpaceData } from './space-blocks/space-data'
import { SpaceSwitcher } from '../spaces/SpaceSwitcher'
import { NavHistoryButtons } from './NavHistoryButtons'

export interface TreeViewProps extends SidebarViewContext {
  /**
   * Render as a preview (the space builder's artboards): the header drawn but inert (no
   * window drag, no clicks), no snapshot published, nothing changes data. The host
   * passes no write handlers.
   */
  preview?: boolean
  /** The space to draw instead of the active one (a preview of another space). */
  space?: Space
  /** Preview only: agent session states (`taskId:taskId` → state) instead of the live ones. */
  agentStates?: Record<string, TerminalState>
  /** Preview only: each block in a frame of the host's (selection, drag). */
  wrapBlock?: (block: SpaceBlock, index: number, content: ReactNode) => ReactNode
  /** Preview only: after the last block (the builder's drop zone). */
  footer?: ReactNode
}

const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac')

/** The macOS window's close / minimize / zoom buttons, as a picture (their own colours). */
function WindowButtons(): React.JSX.Element {
  return (
    <div aria-hidden className="absolute left-0.5 top-1/2 flex -translate-y-1/2 gap-2">
      {['#ff5f57', '#febc2e', '#28c840'].map((color) => (
        <span
          key={color}
          className="size-3 rounded-full"
          style={{ backgroundColor: color, boxShadow: 'inset 0 0 0 0.5px rgba(0,0,0,0.2)' }}
        />
      ))}
    </div>
  )
}

/**
 * Whether a scroll box has content below what it shows (scrolled short of its end):
 * kept current on scroll, on a resize of the box or its content, and when its content
 * is replaced (another space).
 */
function useMoreBelow(): [
  watch: (el: HTMLDivElement | null) => (() => void) | undefined,
  moreBelow: boolean
] {
  const [value, setValue] = useState(false)
  const watch = useCallback((el: HTMLDivElement | null) => {
    if (!el) return undefined
    const update = (): void => setValue(el.scrollHeight - el.scrollTop - el.clientHeight > 1)
    const sizes = new ResizeObserver(update)
    const observe = (): void => {
      sizes.disconnect()
      sizes.observe(el)
      for (const child of el.children) sizes.observe(child)
    }
    const content = new MutationObserver(() => {
      observe()
      update()
    })
    observe()
    content.observe(el, { childList: true })
    el.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      el.removeEventListener('scroll', update)
      sizes.disconnect()
      content.disconnect()
    }
  }, [])
  return [watch, value]
}

/**
 * The tree sidebar (docs/plans/spaces-and-views.md, phase 3): a fixed header, the
 * blocks of the active space, and — where the `spaceSwitcher` setting puts it — the
 * spaces as a segmented control above or below them (the footer's Space menu is the
 * toolbar's). With spaces off (`spacesEnabled`): the plain project tree, no switcher.
 * Every block draws from the same sidebar data.
 */
export function TreeView(props: TreeViewProps) {
  const { preview = false, agentStates, wrapBlock, footer } = props
  const activeSpace = useTabStore(shownSpace)
  const space = props.space ?? activeSpace
  // Spaces off: no switcher (the footer has View settings instead).
  const switcher = useTabStore((s) => (s.spacesEnabled ? s.spaceSwitcher : null))
  // The live tree's data, for the builder's "Real data".
  useEffect(() => {
    if (!preview) publishSidebarSnapshot(props)
  })
  const data = useSpaceData(props)
  const autoHideShortcut = useShortcutDisplay('sidebar-auto-hide')
  const [watchScroll, moreBelow] = useMoreBelow()

  return (
    <div className="@container flex h-full min-h-0 flex-col gap-3 px-1">
      {/* Top icon row — sits in same horizontal hierarchy as project rows so
          rightmost button aligns with project Settings icon by construction.
          pl clears macOS traffic lights (80px total - SidebarGroup p-2 (8) -
          this wrapper's px-1 (4) = 68px). A preview draws it inert: no window drag. */}
      <div
        inert={preview || undefined}
        className={cn(
          'relative flex shrink-0 items-center h-11',
          preview ? 'pointer-events-none' : 'window-drag-region'
        )}
        style={{ paddingLeft: 68, marginTop: 6 }}
      >
        {/* A preview draws the window's macOS buttons where the real ones sit. */}
        {preview && IS_MAC && <WindowButtons />}
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 flex items-center gap-1 select-none text-xs font-medium tracking-wide text-foreground @max-[300px]:hidden"
        >
          <span>Slay</span>
          <img src={logo} alt="" draggable={false} className="h-4 w-auto" />
          <span>Zone</span>
        </div>
        {/* Search, the Space menu and New are in the bottom toolbar (SidebarToolbar). */}
        <div className="flex items-center gap-1 ml-auto">
          <NavHistoryButtons />
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Hide sidebar"
                onClick={() => useTabStore.getState().setSidebarAutoHide(true)}
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent/50 hover:text-foreground transition-colors mr-0.5 window-no-drag"
              >
                <PanelLeftClose className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs">
              {autoHideShortcut
                ? `Hide sidebar · shows on hover at the left edge (${autoHideShortcut})`
                : 'Hide sidebar · shows on hover at the left edge'}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
      {switcher === 'top' && (
        <SpaceSwitcher
          activeId={space.id}
          position="top"
          preview={preview}
          onManageSpaces={props.onManageSpaces}
        />
      )}
      {/* The tree, and below it the bottom switcher with no gap between them: the
          tree's fade meets the bar (its own bottom padding keeps the room the gap gave). */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          ref={watchScroll}
          data-testid={preview ? 'space-preview-scroll' : 'tree-projects-scroll'}
          data-space-id={space.id}
          className={cn(
            'min-h-0 flex-1 overflow-y-auto scrollbar-hide',
            switcher === 'bottom' ? 'pb-7' : 'pb-4',
            // More rows below the fold: the last ones fade into the sidebar.
            moreBelow && '[mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]'
          )}
        >
          <SpaceBlocks
            space={space}
            ctx={props}
            data={data}
            preview={preview}
            agentStates={agentStates}
            wrap={wrapBlock}
          />
          {footer}
        </div>
        {switcher === 'bottom' && (
          <SpaceSwitcher
            activeId={space.id}
            position="bottom"
            preview={preview}
            onManageSpaces={props.onManageSpaces}
          />
        )}
      </div>
    </div>
  )
}

import { ChevronDown, ChevronUp, Lock, Unlock, X } from 'lucide-react'
import { IconButton, Input, Tooltip, TooltipContent, TooltipTrigger } from '@slayzone/ui'
import type { BrowserTab } from '../shared'
import { BrowserLockToggle, BrowserToolbarItems, type BrowserMenuItem } from './browser-menu'

interface BrowserToolbarProps {
  activeLocked: boolean
  findMode: boolean
  activeViewUrl: string
  activeTab: BrowserTab | null
  toggleActiveLock: () => void
  findInputRef: React.RefObject<HTMLInputElement | null>
  findText: string
  handleFindTextChange: (text: string) => void
  findNext: (forward: boolean) => void
  closeFindMode: () => void
  findResult: { active: number; total: number } | null
  /** The browser items (`useBrowserMenuItems`): the pinned ones show here. */
  items: BrowserMenuItem[]
  lockDisabled: boolean
  trailing?: React.ReactNode
}

export function BrowserToolbar({
  activeLocked,
  findMode,
  activeViewUrl,
  activeTab,
  toggleActiveLock,
  findInputRef,
  findText,
  handleFindTextChange,
  findNext,
  closeFindMode,
  findResult,
  items,
  lockDisabled,
  trailing
}: BrowserToolbarProps) {
  return (
    <div className="shrink-0 p-2 border-b flex items-center gap-1 relative">
      {activeLocked && !findMode && (
        <div
          data-testid="browser-agent-lock-banner"
          data-locked="true"
          className="absolute inset-2 z-10 rounded-md border border-amber-500/60 bg-background overflow-hidden"
        >
          <div className="absolute inset-0 bg-amber-500/10 pointer-events-none" />
          <div className="relative h-full flex items-center gap-2 px-2 text-sm text-amber-600 dark:text-amber-400 min-w-0">
            <Lock className="size-3.5 shrink-0" />
            <span className="font-medium shrink-0">Browser controlled by agent</span>
            <span className="truncate text-xs opacity-70 font-mono">
              {activeViewUrl || activeTab?.url || ''}
            </span>
            <button
              type="button"
              data-testid="browser-agent-lock-toggle"
              data-locked="true"
              onClick={toggleActiveLock}
              className="ml-auto shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-500"
              aria-label="Unlock tab (resume user input)"
            >
              <Unlock className="size-3.5" /> Unlock
            </button>
          </div>
        </div>
      )}
      {findMode ? (
        <>
          <Input
            ref={findInputRef}
            value={findText}
            onChange={(e) => handleFindTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                findNext(!e.shiftKey)
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                closeFindMode()
              }
            }}
            placeholder="Find in page..."
            className="flex-1 h-7 text-sm"
          />
          {findResult && (
            <span className="text-xs text-muted-foreground whitespace-nowrap px-1">
              {findResult.total > 0 ? `${findResult.active} of ${findResult.total}` : 'No matches'}
            </span>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <IconButton
                  aria-label="Previous match"
                  variant="ghost"
                  size="icon-sm"
                  disabled={!findText}
                  onClick={() => findNext(false)}
                >
                  <ChevronUp className="size-4" />
                </IconButton>
              </span>
            </TooltipTrigger>
            <TooltipContent>Previous match (⇧Enter)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <IconButton
                  aria-label="Next match"
                  variant="ghost"
                  size="icon-sm"
                  disabled={!findText}
                  onClick={() => findNext(true)}
                >
                  <ChevronDown className="size-4" />
                </IconButton>
              </span>
            </TooltipTrigger>
            <TooltipContent>Next match (Enter)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <IconButton
                  aria-label="Close find"
                  variant="ghost"
                  size="icon-sm"
                  onClick={closeFindMode}
                >
                  <X className="size-4" />
                </IconButton>
              </span>
            </TooltipTrigger>
            <TooltipContent>Close (Esc)</TooltipContent>
          </Tooltip>
        </>
      ) : (
        <div className="contents" {...(activeLocked ? { inert: '' as unknown as undefined } : {})}>
          <BrowserToolbarItems
            items={items}
            trailing={
              <>
                {trailing}
                <BrowserLockToggle
                  activeTab={activeTab}
                  disabled={lockDisabled}
                  onToggle={toggleActiveLock}
                />
              </>
            }
          />
        </div>
      )}
    </div>
  )
}

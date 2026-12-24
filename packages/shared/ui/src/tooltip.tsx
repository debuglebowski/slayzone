import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'

import {
  GoesUnderModal,
  HoverSurfaceProvider,
  useHoverOpen,
  useIsSurfaceCovered
} from './modal-layer'
import { cn } from './utils'

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

// NOTE: Tooltip does NOT wrap its own TooltipProvider. The shadcn/ui default does,
// which spawns one Provider per <Tooltip> — ~2,000 of them accumulated in a long-lived
// renderer (heap snapshots), and each provider's overlay/dismissable-layer state was a
// retained-fiber leak source. Instead a SINGLE TooltipProvider is mounted once at each
// window root (see the renderer main.tsx files). Radix requires a Provider ancestor, so
// every render root must mount one.
function Tooltip({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const { surface, ...openState } = useHoverOpen({ open, defaultOpen, onOpenChange })
  return (
    <HoverSurfaceProvider surface={surface}>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} {...openState} />
    </HoverSurfaceProvider>
  )
}

function TooltipTrigger({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 0,
  showArrow = true,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & { showArrow?: boolean }) {
  if (useIsSurfaceCovered()) return null
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          'bg-foreground text-background selection:bg-background/30 selection:text-background animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit origin-(--radix-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs',
          className
        )}
        {...props}
      >
        {children}
        <GoesUnderModal />
        {showArrow && (
          <TooltipPrimitive.Arrow className="bg-foreground fill-foreground z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px]" />
        )}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }

import * as React from 'react'
import * as HoverCardPrimitive from '@radix-ui/react-hover-card'

import {
  GoesUnderModal,
  HoverSurfaceProvider,
  useHoverOpen,
  useIsSurfaceCovered
} from './modal-layer'
import { cn } from './utils'

/** A preview shown while the pointer rests on its trigger (Radix HoverCard). */
function HoverCard({
  openDelay = 400,
  closeDelay = 120,
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  const { surface, ...openState } = useHoverOpen({ open, defaultOpen, onOpenChange })
  return (
    <HoverSurfaceProvider surface={surface}>
      <HoverCardPrimitive.Root
        data-slot="hover-card"
        openDelay={openDelay}
        closeDelay={closeDelay}
        {...props}
        {...openState}
      />
    </HoverSurfaceProvider>
  )
}

function HoverCardTrigger({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
}

function HoverCardContent({
  className,
  align = 'start',
  sideOffset = 6,
  children,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  if (useIsSurfaceCovered()) return null
  return (
    <HoverCardPrimitive.Portal>
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-80 origin-(--radix-hover-card-content-transform-origin) rounded-md border p-3 text-sm shadow-md outline-hidden',
          className
        )}
        {...props}
      >
        {children}
        <GoesUnderModal />
      </HoverCardPrimitive.Content>
    </HoverCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardTrigger, HoverCardContent }

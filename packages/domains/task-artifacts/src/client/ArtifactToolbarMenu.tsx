import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  Columns2,
  EyeOff,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Save,
  X,
  type LucideIcon
} from 'lucide-react'
import {
  Button,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  usePanelMenu,
  type PanelMenuChoice,
  type PanelMenuModel
} from '@slayzone/ui'
import type { RenderMode } from '@slayzone/task-contracts'
import { useArtifactToolbarPins, type ArtifactToolbarActionId } from './artifact-toolbar-pins'
import {
  ArtifactToolbarActionButton,
  ArtifactToolbarSubmenu,
  MENU_ITEM_FOCUS
} from './ArtifactToolbarSubmenu'

export interface ArtifactToolbarAction {
  id: ArtifactToolbarActionId
  label: string
  icon: LucideIcon
  control: ReactNode
  content?: (close: () => void) => ReactNode
  submenuClassName?: string
  run?: () => void
  /** A toggle (`run` flips it): its menu row shows whether it is on. */
  pressed?: boolean
}

export function ArtifactToolbarMenu({
  actions,
  artifactId,
  mode,
  format
}: {
  actions: readonly ArtifactToolbarAction[]
  artifactId: string
  mode: RenderMode
  format: string
}) {
  const { pins, hasOverride, togglePin, saveDefault, reset } = useArtifactToolbarPins(
    artifactId,
    mode
  )
  const [open, setOpen] = useState(false)
  // An action's submenu, or the panel's Split beside / New tab picker.
  const [submenu, setSubmenu] = useState<
    ArtifactToolbarActionId | 'panel-split' | 'panel-tab' | null
  >(null)
  const panelMenu = usePanelMenu()
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const pinned = pins.flatMap((id) => actions.find((action) => action.id === id) ?? [])
  const defaultButton = useRef<HTMLButtonElement>(null)
  const saved = savedAt !== null

  useEffect(() => {
    if (savedAt === null) return
    const timer = window.setTimeout(
      () => setSavedAt(null),
      Math.max(0, 1600 - (Date.now() - savedAt))
    )
    return () => window.clearTimeout(timer)
  }, [savedAt])

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) {
      setSubmenu(null)
      setSavedAt(null)
    }
  }

  const close = () => changeOpen(false)

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {pinned.length > 0 && (
        <div
          aria-label="Pinned artifact actions"
          role="group"
          className="flex min-w-0 items-center gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none]"
        >
          {pinned.map(({ id, control }) => (
            <div key={id} className="shrink-0">
              {control}
            </div>
          ))}
        </div>
      )}
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          {/* The panel's ⋯, as on every panel: its actions, then the panel's items. */}
          <IconButton
            type="button"
            variant="ghost"
            className="size-7 shrink-0"
            aria-label="More artifact actions"
            data-testid="panel-menu"
          >
            <MoreHorizontal className="size-3.5" />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          aria-label="Artifact actions"
          align="end"
          collisionPadding={8}
          className="flex max-h-[var(--radix-popover-content-available-height)] w-60 max-w-[var(--radix-popover-content-available-width)] flex-col overflow-hidden p-1"
        >
          <div className="min-h-0 overflow-y-auto">
            {actions.map((action) => {
              const { id, label, run, content } = action
              const isPinned = pins.includes(id)
              const pinLabel = `${isPinned ? 'Unpin' : 'Pin'} ${label}`
              const pin = (
                <Tooltip disableHoverableContent>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={cn(
                        'size-9',
                        MENU_ITEM_FOCUS,
                        isPinned ? 'text-primary' : 'text-muted-foreground'
                      )}
                      aria-label={pinLabel}
                      aria-pressed={isPinned}
                      onClick={() => {
                        setSubmenu(null)
                        togglePin(id)
                        setSavedAt(null)
                      }}
                    >
                      <Pin
                        className={cn('size-4', isPinned && 'fill-current')}
                        aria-hidden="true"
                      />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="left" sideOffset={4}>
                    {pinLabel}
                  </TooltipContent>
                </Tooltip>
              )
              if (content) {
                const expanded = submenu === id
                return (
                  <ArtifactToolbarSubmenu
                    key={id}
                    action={action}
                    open={expanded}
                    onOpenChange={(next) =>
                      setSubmenu((current) => (next ? id : current === id ? null : current))
                    }
                    options={expanded ? content(close) : null}
                    className={action.submenuClassName}
                  >
                    {pin}
                  </ArtifactToolbarSubmenu>
                )
              }
              return (
                <div key={id} className="flex items-center gap-0.5">
                  <ArtifactToolbarActionButton
                    action={action}
                    opensOptions={false}
                    aria-pressed={action.pressed}
                    onClick={() => {
                      close()
                      run?.()
                    }}
                  />
                  {pin}
                </div>
              )
            })}
          </div>
          {/* The pins above, saved as this format's default: a row like them. */}
          <div className="flex items-center gap-0.5">
            <ArtifactToolbarActionButton
              ref={defaultButton}
              action={{ label: `Set as default for ${format}`, icon: saved ? Check : Save }}
              opensOptions={false}
              aria-label={saved ? `Saved as default for ${format}` : undefined}
              onClick={() => {
                saveDefault()
                setSavedAt(Date.now())
              }}
            />
            <span aria-hidden="true" className="size-9 shrink-0" />
            {saved && (
              <span role="status" className="sr-only">
                Saved
              </span>
            )}
          </div>
          {hasOverride && (
            <div className="flex items-center gap-0.5">
              <ArtifactToolbarActionButton
                action={{ label: 'Reset pins', icon: RotateCcw }}
                opensOptions={false}
                title="Reset pins to default"
                onClick={() => {
                  defaultButton.current?.focus()
                  reset()
                  setSavedAt(null)
                }}
              />
              <span aria-hidden="true" className="size-9 shrink-0" />
            </div>
          )}
          {panelMenu && (
            <PanelRows model={panelMenu} submenu={submenu} setSubmenu={setSubmenu} close={close} />
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

type PanelSubmenu = 'panel-split' | 'panel-tab'

/** The Add panel picker, in the menu's option style. */
function PanelPicker({
  model,
  onPick
}: {
  model: PanelMenuModel
  onPick: (choice: PanelMenuChoice) => void
}): ReactNode {
  const option = (c: PanelMenuChoice) => (
    <Button
      key={c.key}
      type="button"
      variant="ghost"
      size="sm"
      className={cn('h-8 w-full justify-start gap-2 px-2 text-xs', MENU_ITEM_FOCUS)}
      onClick={() => onPick(c)}
    >
      <c.icon className={cn('size-3.5', c.iconClassName)} />
      {c.label}
    </Button>
  )
  return model.sections.map((section, i) => (
    <div key={section.label} role="group" aria-label={section.label}>
      {i > 0 && <div className="-mx-1 my-1 h-px bg-border" />}
      <div className="px-2 py-1.5 text-xs text-muted-foreground">{section.label}</div>
      {section.choices
        .flatMap((c) => (c.submenu ? [c.submenu.all, ...c.submenu.picks] : [c]))
        .map(option)}
    </div>
  ))
}

/**
 * The panel's own items at the menu's bottom, in its row style: Split beside ▸ and
 * New tab ▸ (the Add panel picker), Rename panel, Hide panel, Close panel.
 */
function PanelRows({
  model,
  submenu,
  setSubmenu,
  close
}: {
  model: PanelMenuModel
  submenu: string | null
  setSubmenu: (next: PanelSubmenu | null) => void
  close: () => void
}): ReactNode {
  const spacer = <span aria-hidden="true" className="size-9 shrink-0" />
  const pickerRow = (
    id: PanelSubmenu,
    label: string,
    icon: LucideIcon,
    pick: (c: PanelMenuChoice) => void
  ) => {
    const expanded = submenu === id
    return (
      <ArtifactToolbarSubmenu
        key={id}
        action={{ label, icon }}
        open={expanded}
        onOpenChange={(next) =>
          setSubmenu(next ? id : submenu === id ? null : (submenu as PanelSubmenu | null))
        }
        options={
          expanded ? (
            <PanelPicker
              model={model}
              onPick={(c) => {
                close()
                pick(c)
              }}
            />
          ) : null
        }
      >
        {spacer}
      </ArtifactToolbarSubmenu>
    )
  }
  const row = (label: string, icon: LucideIcon, run: () => void, destructive = false) => (
    <div key={label} className="flex items-center gap-0.5">
      <ArtifactToolbarActionButton
        action={{ label, icon }}
        opensOptions={false}
        className={destructive ? 'text-destructive [&_svg]:!text-destructive' : undefined}
        onClick={() => {
          close()
          run()
        }}
      />
      {spacer}
    </div>
  )
  return (
    <>
      <div className="-mx-1 my-1 h-px bg-border" />
      {pickerRow('panel-split', 'Split beside', Columns2, model.splitBeside)}
      {pickerRow('panel-tab', 'New tab', Plus, model.addTab)}
      <div className="-mx-1 my-1 h-px bg-border" />
      {row('Rename panel', Pencil, model.rename)}
      {row('Hide panel', EyeOff, model.hide)}
      <div className="-mx-1 my-1 h-px bg-border" />
      {row('Close panel', X, model.close, true)}
    </>
  )
}

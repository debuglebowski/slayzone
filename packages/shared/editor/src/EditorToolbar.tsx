import type { ReactNode } from 'react'
import {
  toggleEmphasisCommand,
  toggleStrongCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand
} from '@milkdown/preset-commonmark'
import { cn } from '@slayzone/ui'
import { toggleTaskListCommand } from './editor-commands'
import type { FormatState } from './rich-text-editor.types'

/** Every command key a toolbar button can emit. */
export type ToolbarCommand =
  | typeof toggleStrongCommand.key
  | typeof toggleEmphasisCommand.key
  | typeof wrapInBulletListCommand.key
  | typeof wrapInOrderedListCommand.key
  | typeof toggleTaskListCommand.key

interface ToolbarItem {
  label: string
  command: ToolbarCommand
  activeWhen: keyof FormatState
  glyph: ReactNode
}

/** 14px stroked glyph in the current text colour. */
function StrokeIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={14}
      height={14}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

const BULLETS_GLYPH = (
  <StrokeIcon>
    <circle cx="3" cy="4" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="3" cy="8" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="3" cy="12" r="0.9" fill="currentColor" stroke="none" />
    <path d="M6.5 4h7M6.5 8h7M6.5 12h7" />
  </StrokeIcon>
)

const NUMBERS_GLYPH = (
  <StrokeIcon>
    <path d="M2.5 2.75 3.5 2.25v3.5" strokeWidth={1.1} />
    <path d="M2.4 9.6c.2-.5.6-.8 1.1-.8.6 0 1 .4 1 .9 0 .8-2.1 1.6-2.1 2.6h2.2" strokeWidth={1.1} />
    <path d="M7 4h6.5M7 8h6.5M7 12h6.5" />
  </StrokeIcon>
)

const CHECKS_GLYPH = (
  <StrokeIcon>
    <rect x="1.75" y="2.25" width="4" height="4" rx="0.8" />
    <path d="m2.6 4.3.9.9 1.5-1.7" strokeWidth={1.1} />
    <rect x="1.75" y="9.75" width="4" height="4" rx="0.8" />
    <path d="M8 4.25h5.5M8 11.75h5.5" />
  </StrokeIcon>
)

const INLINE_ITEMS: ToolbarItem[] = [
  {
    label: 'Bold',
    command: toggleStrongCommand.key,
    activeWhen: 'bold',
    glyph: <span className="text-[13px] font-bold leading-none">B</span>
  },
  {
    label: 'Italic',
    command: toggleEmphasisCommand.key,
    activeWhen: 'italic',
    glyph: <span className="font-serif text-[13px] italic leading-none">I</span>
  }
]

const BLOCK_ITEMS: ToolbarItem[] = [
  {
    label: 'Bullet list',
    command: wrapInBulletListCommand.key,
    activeWhen: 'bulletList',
    glyph: BULLETS_GLYPH
  },
  {
    label: 'Ordered list',
    command: wrapInOrderedListCommand.key,
    activeWhen: 'orderedList',
    glyph: NUMBERS_GLYPH
  },
  {
    label: 'Checkbox list',
    command: toggleTaskListCommand.key,
    activeWhen: 'taskList',
    glyph: CHECKS_GLYPH
  }
]

interface EditorToolbarProps {
  formatState: FormatState
  onCommand: (cmd: ToolbarCommand) => void
}

/** Optional WYSIWYG formatting strip above the notes editor. */
export function EditorToolbar({ formatState, onCommand }: EditorToolbarProps) {
  const renderItem = (item: ToolbarItem) => {
    const on = formatState[item.activeWhen]
    return (
      <button
        key={item.label}
        type="button"
        aria-label={item.label}
        title={item.label}
        aria-pressed={on}
        // Keep focus (and the caret) in the editor: a focused button would blur it,
        // firing the editor's onBlur and sending further typing nowhere.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onCommand(item.command)}
        className={cn(
          'inline-flex size-6 items-center justify-center rounded transition-colors',
          on
            ? 'bg-accent text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
        )}
      >
        {item.glyph}
      </button>
    )
  }

  return (
    <div className="flex items-center gap-0.5 border-b border-border/60 px-2 py-1">
      {INLINE_ITEMS.map(renderItem)}
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />
      {BLOCK_ITEMS.map(renderItem)}
    </div>
  )
}

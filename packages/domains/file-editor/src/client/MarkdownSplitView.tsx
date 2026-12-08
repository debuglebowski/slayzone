import {
  useState,
  useEffect,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject
} from 'react'
import { Markdown } from '@slayzone/markdown/client'
import { getThemeEditorColors, useAppearance, useTheme } from '@slayzone/ui'
import {
  buildEditorThemeStyle,
  resolveReadOnlyLinkClickTarget,
  type LinkOpenTarget
} from '@slayzone/editor'
import type { EditorView } from '@codemirror/view'
import { CodeEditor } from './CodeEditor'

interface MarkdownSplitViewProps {
  filePath: string
  content: string
  onChange: (content: string) => void
  onSave: () => void
  /** Clicked preview links (read-only: bare click opens too). */
  onOpenLink: (href: string, target: LinkOpenTarget) => void
  version?: number
  goToPosition?: { line: number; col: number } | null
  onGoToPositionApplied?: () => void
  minimap?: boolean
  viewHandleRef?: MutableRefObject<EditorView | null>
}

/** Pause after the last keystroke before the preview re-renders. */
const PREVIEW_SETTLE_MS = 300

type SourcePos = { line: number; col: number }

/** Source line a preview element was rendered from (nearest `data-source-line`), else 1. */
function sourceLineOf(el: Element): number {
  const raw = el.closest('[data-source-line]')?.getAttribute('data-source-line')
  const line = raw == null ? Number.NaN : Number(raw)
  return Number.isInteger(line) && line > 0 ? line : 1
}

/** `content`, but only once it has stopped changing for `PREVIEW_SETTLE_MS`. */
function useSettledText(content: string): string {
  const [settled, setSettled] = useState(content)
  useEffect(() => {
    if (settled === content) return
    const timer = setTimeout(() => setSettled(content), PREVIEW_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [content, settled])
  return settled
}

export function MarkdownSplitView({
  filePath,
  content,
  onChange,
  onSave,
  onOpenLink,
  version,
  goToPosition,
  onGoToPositionApplied,
  minimap,
  viewHandleRef
}: MarkdownSplitViewProps) {
  const { editorThemeId, contentVariant } = useTheme()
  const { notesReadability, notesWidth } = useAppearance()
  const previewText = useSettledText(content)

  // A jump requested by clicking the preview beats the caller's position.
  const [previewJump, setPreviewJump] = useState<SourcePos | null>(null)
  const effectivePosition = previewJump ?? goToPosition ?? null

  const handlePositionApplied = () => {
    if (previewJump) setPreviewJump(null)
    else onGoToPositionApplied?.()
  }

  const handlePreviewClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest('a[href]')
    if (anchor && event.currentTarget.contains(anchor)) {
      // The app window itself must never navigate.
      event.preventDefault()
      const href = anchor.getAttribute('href') ?? ''
      const openAs = resolveReadOnlyLinkClickTarget(href, event)
      if (openAs) onOpenLink(href, openAs)
      return
    }
    setPreviewJump({ line: sourceLineOf(target), col: 0 })
  }

  const blockAuxNavigation = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault()
  }

  return (
    <div className="flex h-full min-h-0 w-full">
      <div className="min-w-0 flex-1 basis-0">
        <CodeEditor
          filePath={filePath}
          content={content}
          onChange={onChange}
          onSave={onSave}
          version={version}
          minimap={minimap}
          viewHandleRef={viewHandleRef}
          goToPosition={effectivePosition}
          onGoToPositionApplied={handlePositionApplied}
        />
      </div>
      <div aria-hidden="true" className="w-px shrink-0 bg-border" />
      <div
        className="min-w-0 flex-1 basis-0 overflow-hidden"
        onClick={handlePreviewClick}
        onAuxClick={blockAuxNavigation}
      >
        <div
          className="mk-doc h-full"
          data-readability={notesReadability}
          data-width={notesWidth}
          style={buildEditorThemeStyle(
            getThemeEditorColors(editorThemeId, contentVariant),
            undefined,
            undefined
          )}
        >
          <div className="mk-doc-scroll">
            <div className="mk-doc-body">
              <Markdown attachSourceLines>{previewText}</Markdown>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

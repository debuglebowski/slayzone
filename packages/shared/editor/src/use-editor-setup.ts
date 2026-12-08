import { useEffect, useInsertionEffect, useRef, useState, type MutableRefObject } from 'react'
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, serializerCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { gfm } from '@milkdown/preset-gfm'
import { history } from '@milkdown/plugin-history'
import { indent } from '@milkdown/plugin-indent'
import { listener, listenerCtx } from '@milkdown/plugin-listener'
import { replaceAll, $prose } from '@milkdown/utils'
import { Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { createPlaceholderPlugin } from './milkdown-placeholder'
import { listItemMovePlugin } from './milkdown-list-move'
import { escapeBlurPlugin } from './milkdown-escape-blur'
import { taskListPlugin } from './milkdown-task-list'
import { htmlRenderPlugin } from './milkdown-html-render'
import { createLinkClickPlugin, type LinkOpenTarget } from './milkdown-link-click'
import { createRefLinkPlugin } from './milkdown-ref-link'
import { useRefOpener, useRefScope } from '@slayzone/refs/client'
import { mermaidRenderPlugin } from './milkdown-mermaid-render'
import { remarkFrontmatterPlugin, frontmatterSchema, frontmatterView } from './milkdown-frontmatter'
import {
  createArtifactLinkPlugin,
  insertArtifactLinkAtCursor,
  type ArtifactMentionState
} from './milkdown-artifact-link'
import { extractImageFilesFromDataTransfer } from './use-image-paste-drop'
import { createSearchHighlightPlugin } from './milkdown-search-highlight'
import type { FormatState } from './rich-text-editor.types'
import { emptyFormatState } from './rich-text-editor.constants'
import { readFormatState } from './rich-text-editor.utils'
import { toggleTaskListCommand } from './editor-commands'

type InsertArtifactLink = (
  view: import('@milkdown/prose/view').EditorView,
  artifactId: string,
  artifactTitle: string
) => void

interface UseEditorSetupArgs {
  value: string
  placeholder: string
  autoFocus?: boolean
  frontmatter?: boolean
  editorRef?: MutableRefObject<Editor | null>
  onChange: (markdown: string) => void
  onBlur?: (markdown: string) => void
  onReady?: (editor: Editor) => void
  onSave?: () => void
  htmlResolveSrc?: (src: string) => string
  htmlOnLinkClick?: (resolvedHref: string) => void
  onOpenLink?: (href: string, target: LinkOpenTarget) => void
  onArtifactClick?: (artifactId: string) => void
  onSearchMatchCountChange?: (count: number) => void
  onUploadImages?: (files: File[]) => Promise<Array<{ id: string; title: string }>>
}

interface UseEditorSetupResult {
  containerRef: MutableRefObject<HTMLDivElement | null>
  editorInstanceRef: MutableRefObject<Editor | null>
  editorReady: boolean
  formatState: FormatState
  mentionState: ArtifactMentionState | null
  setMentionState: (state: ArtifactMentionState | null) => void
  insertArtifactLinkRef: MutableRefObject<InsertArtifactLink | null>
}

/**
 * Creates and configures the Milkdown editor: builds every plugin, wires their
 * callbacks to local React state, runs the create-on-mount effect, and keeps the
 * editor's content in sync with the `value` prop. Owns all editor-internal refs
 * and the reactive states (`editorReady`, `formatState`, `mentionState`).
 */
export function useEditorSetup({
  value,
  placeholder,
  autoFocus,
  frontmatter,
  editorRef: externalEditorRef,
  onChange,
  onBlur,
  onReady,
  onSave,
  htmlResolveSrc,
  htmlOnLinkClick,
  onOpenLink,
  onArtifactClick,
  onSearchMatchCountChange,
  onUploadImages
}: UseEditorSetupArgs): UseEditorSetupResult {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorInstanceRef = useRef<Editor | null>(null)
  const onChangeRef = useRef(onChange)
  const onBlurRef = useRef(onBlur)
  const onReadyRef = useRef(onReady)
  const contentRef = useRef(value)
  // The latest `value` prop. The editor is (re)built from it, not from
  // contentRef: a value that changed while a hidden <Activity> tab had the
  // sync effect below torn down must not be lost when the tab is shown.
  const valueRef = useRef(value)
  useInsertionEffect(() => {
    valueRef.current = value
  })
  // What the editor held when it was last torn down (a tab hide destroys it,
  // a show rebuilds it), restored onto the same text so the caret and scroll
  // survive. Undo history cannot: the rebuilt editor has its own schema.
  // Scroll is recorded while visible: a display:none scroller reads 0.
  const savedRef = useRef<{ markdown: string; anchor: number; head: number } | null>(null)
  const scrollTopRef = useRef(0)
  const suppressOnChange = useRef(false)
  const [formatState, setFormatState] = useState<FormatState>(emptyFormatState)
  const [editorReady, setEditorReady] = useState(false)
  const [mentionState, setMentionState] = useState<ArtifactMentionState | null>(null)
  const onArtifactClickRef = useRef(onArtifactClick)
  useEffect(() => {
    onArtifactClickRef.current = onArtifactClick
  })
  const onSearchMatchCountChangeRef = useRef(onSearchMatchCountChange)
  useEffect(() => {
    onSearchMatchCountChangeRef.current = onSearchMatchCountChange
  })
  const onUploadImagesRef = useRef(onUploadImages)
  useEffect(() => {
    onUploadImagesRef.current = onUploadImages
  })
  const insertArtifactLinkRef = useRef<InsertArtifactLink | null>(null)

  const onSaveRef = useRef(onSave)
  useEffect(() => {
    onSaveRef.current = onSave
  })
  const htmlResolveSrcRef = useRef(htmlResolveSrc)
  useEffect(() => {
    htmlResolveSrcRef.current = htmlResolveSrc
  })
  const htmlOnLinkClickRef = useRef(htmlOnLinkClick)
  useEffect(() => {
    htmlOnLinkClickRef.current = htmlOnLinkClick
  })
  const onOpenLinkRef = useRef(onOpenLink)
  useEffect(() => {
    onOpenLinkRef.current = onOpenLink
  })
  // SlayZone references in the document open through the app's opener (`@slayzone/refs`).
  const openRef = useRefOpener()
  const refScope = useRefScope()
  const openRefRef = useRef(openRef)
  const refScopeRef = useRef(refScope)
  useEffect(() => {
    openRefRef.current = openRef
    refScopeRef.current = refScope
  })

  useEffect(() => {
    onChangeRef.current = onChange
  })
  useEffect(() => {
    onBlurRef.current = onBlur
  })
  useEffect(() => {
    onReadyRef.current = onReady
  })

  // Create editor
  useEffect(() => {
    if (!containerRef.current) return
    const scroller = containerRef.current
    const onScroll = (): void => {
      scrollTopRef.current = scroller.scrollTop
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const start = valueRef.current
    contentRef.current = start
    let alive = true

    let prevFormats = emptyFormatState
    const formatStatePlugin = $prose(
      () =>
        new Plugin({
          key: new PluginKey('formatState'),
          view: () => ({
            update: (view) => {
              const next = readFormatState(view.state)
              if (
                next.bold !== prevFormats.bold ||
                next.italic !== prevFormats.italic ||
                next.bulletList !== prevFormats.bulletList ||
                next.orderedList !== prevFormats.orderedList ||
                next.taskList !== prevFormats.taskList
              ) {
                prevFormats = next
                setFormatState(next)
              }
            }
          })
        })
    )

    // Blur: report an edit the listener has not yet (it debounces), so a save on
    // blur sees it, then blur with the markdown the editor holds.
    const blurHandlerPlugin = $prose(
      (ctx) =>
        new Plugin({
          key: new PluginKey('blurHandler'),
          props: {
            handleDOMEvents: {
              blur: (view) => {
                const markdown = ctx.get(serializerCtx)(view.state.doc)
                if (!suppressOnChange.current && markdown !== contentRef.current) {
                  contentRef.current = markdown
                  onChangeRef.current(markdown)
                }
                onBlurRef.current?.(contentRef.current)
                return false
              }
            }
          }
        })
    )

    const placeholderPlugin = createPlaceholderPlugin(placeholder)

    // Artifact link plugins (only when artifacts prop is provided)
    const artifactPlugins = createArtifactLinkPlugin(
      (artifactId) => onArtifactClickRef.current?.(artifactId),
      (state) => setMentionState(state)
    )
    insertArtifactLinkRef.current = artifactPlugins.insertArtifactLink

    const linkClickPlugin = createLinkClickPlugin((href, target) =>
      onOpenLinkRef.current?.(href, target)
    )

    const refLinkPlugin = createRefLinkPlugin((target, opts) => {
      const open = openRefRef.current
      if (!open) return false
      open(target, {
        ...opts,
        taskId: refScopeRef.current.taskId ?? undefined,
        hubId: refScopeRef.current.hubId ?? null
      })
      return true
    })

    const searchPlugin = createSearchHighlightPlugin({
      onMatchCountChange: (n) => onSearchMatchCountChangeRef.current?.(n)
    })

    const imagePastePlugin = $prose(
      () =>
        new Plugin({
          key: new PluginKey('imagePasteDrop'),
          props: {
            handlePaste: (view, event) => {
              const upload = onUploadImagesRef.current
              if (!upload) return false
              const files = extractImageFilesFromDataTransfer(event.clipboardData)
              if (files.length === 0) return false
              event.preventDefault()
              void upload(files).then((results) => {
                for (const r of results) insertArtifactLinkAtCursor(view, r.id, r.title)
              })
              return true
            },
            handleDrop: (view, event) => {
              const upload = onUploadImagesRef.current
              if (!upload) return false
              const files = extractImageFilesFromDataTransfer(event.dataTransfer)
              if (files.length === 0) return false
              event.preventDefault()
              void upload(files).then((results) => {
                for (const r of results) insertArtifactLinkAtCursor(view, r.id, r.title)
              })
              return true
            }
          }
        })
    )

    const htmlOpts =
      htmlResolveSrcRef.current || htmlOnLinkClickRef.current
        ? {
            ...(htmlResolveSrcRef.current
              ? { resolveSrc: (src: string) => htmlResolveSrcRef.current!(src) }
              : {}),
            ...(htmlOnLinkClickRef.current
              ? { onLinkClick: (href: string) => htmlOnLinkClickRef.current!(href) }
              : {})
          }
        : undefined

    let editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, containerRef.current!)
        ctx.set(defaultValueCtx, start)
      })
      .config((ctx) => {
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown, prevMarkdown) => {
          if (suppressOnChange.current) return
          if (markdown === prevMarkdown) return
          // Reported already (on blur).
          if (markdown === contentRef.current) return
          contentRef.current = markdown
          onChangeRef.current(markdown)
        })
      })
      .use(commonmark)
      .use(gfm)
      .use(htmlRenderPlugin(htmlOpts))
      .use(history)
      .use(indent)
      .use(listener)
      .use(placeholderPlugin)
      .use(listItemMovePlugin)
      .use(escapeBlurPlugin)
      .use(taskListPlugin)
      .use(mermaidRenderPlugin)
      .use(toggleTaskListCommand)
      .use(formatStatePlugin)
      .use(blurHandlerPlugin)
      .use(artifactPlugins.artifactLinkDecoPlugin)
      .use(artifactPlugins.artifactMentionPlugin)
      .use(refLinkPlugin)
      .use(linkClickPlugin)
      .use(searchPlugin)
      .use(imagePastePlugin)

    if (frontmatter) {
      editor = editor.use(remarkFrontmatterPlugin).use(frontmatterSchema).use(frontmatterView)
    }

    let saveKeydownTeardown: (() => void) | null = null

    editor
      .create()
      .then((e) => {
        editorInstanceRef.current = e
        if (externalEditorRef) externalEditorRef.current = e

        const saved = savedRef.current
        if (alive && saved && saved.markdown === start) {
          const view = e.ctx.get(editorViewCtx)
          const size = view.state.doc.content.size
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(
                view.state.doc,
                Math.min(saved.anchor, size),
                Math.min(saved.head, size)
              )
            )
          )
          scroller.scrollTop = scrollTopRef.current
        }

        setEditorReady(true)

        if (autoFocus) {
          const view = e.ctx.get(editorViewCtx)
          view.focus()
        }

        // Cmd+S / Ctrl+S — install on editor DOM only when host opts in
        if (onSaveRef.current) {
          const view = e.ctx.get(editorViewCtx)
          const handler = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 's') {
              event.preventDefault()
              onSaveRef.current?.()
            }
          }
          view.dom.addEventListener('keydown', handler)
          saveKeydownTeardown = () => view.dom.removeEventListener('keydown', handler)
        }

        onReadyRef.current?.(e)
      })
      .catch((err) => {
        console.error('[RichTextEditor] Failed to create editor:', err)
      })

    return () => {
      alive = false
      scroller.removeEventListener('scroll', onScroll)
      const current = editorInstanceRef.current
      if (current) {
        // Report an edit the listener has not yet (it debounces): an editor torn
        // down right after typing (tab closed or hidden) must not drop it.
        const markdown = current.ctx.get(serializerCtx)(current.ctx.get(editorViewCtx).state.doc)
        if (!suppressOnChange.current && markdown !== contentRef.current) {
          contentRef.current = markdown
          onChangeRef.current(markdown)
        }
        const { anchor, head } = current.ctx.get(editorViewCtx).state.selection
        savedRef.current = { markdown: contentRef.current, anchor, head }
      }
      saveKeydownTeardown?.()
      editor.destroy().catch(() => {
        // Teardown is best-effort: the component is already unmounting, and a
        // destroy that rejects (editor never finished creating) leaves nothing
        // to clean up anyway.
      })
      editorInstanceRef.current = null
      if (externalEditorRef) externalEditorRef.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync external value changes
  useEffect(() => {
    const editor = editorInstanceRef.current
    if (!editor || contentRef.current === value) return
    contentRef.current = value
    suppressOnChange.current = true
    try {
      editor.action(replaceAll(value, true))
    } catch {
      // Editor may not be ready yet
    }
    suppressOnChange.current = false
  }, [value])

  return {
    containerRef,
    editorInstanceRef,
    editorReady,
    formatState,
    mentionState,
    setMentionState,
    insertArtifactLinkRef
  }
}

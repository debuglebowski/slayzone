import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import { Sparkles, Check, ArrowLeft, ArrowRight, Info, Layers } from 'lucide-react'
import { Button, Tooltip, TooltipContent, TooltipTrigger, cn } from '@slayzone/ui'
import { useAppearance } from '@slayzone/ui'
import { useTheme } from '@slayzone/ui'
import { getThemeEditorColors } from '@slayzone/ui'
import { EditorView, basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { javascript } from '@codemirror/lang-javascript'
import { buildCodeMirrorTheme } from './codemirror-theme'
import type { ConflictAnalysis } from '../shared/types'
import type { MergeContext } from '@slayzone/task-contracts'

interface ConflictFileViewProps {
  repoPath: string
  filePath: string
  agentId: string
  onResolved: () => void
  branchContext: MergeContext
}

type PanelId = 'base' | 'ours' | 'theirs'

function resolveLabels(ctx: MergeContext): {
  oursLabel: string
  oursDesc: string
  theirsLabel: string
  theirsDesc: string
} {
  if (ctx.type === 'merge') {
    return {
      oursLabel: ctx.targetBranch,
      oursDesc: 'Your current branch — the code you had before the merge',
      theirsLabel: ctx.sourceBranch,
      theirsDesc: 'The incoming branch being merged in'
    }
  }
  // Rebase: git swaps ours/theirs from user perspective
  return {
    oursLabel: ctx.targetBranch,
    oursDesc: 'The branch you\'re rebasing onto — git calls this "ours" during rebase',
    theirsLabel: ctx.sourceBranch,
    theirsDesc: 'Your commits being replayed — git calls this "theirs" during rebase'
  }
}

export function ConflictFileView({
  repoPath,
  filePath,
  agentId,
  onResolved,
  branchContext
}: ConflictFileViewProps) {
  const trpc = useTRPC()
  const { mutateAsync: writeResolvedFile } = useMutation(
    trpc.worktrees.writeResolvedFile.mutationOptions()
  )
  const { mutateAsync: stageFile } = useMutation(trpc.worktrees.stageFile.mutationOptions())
  const { mutateAsync: analyzeConflict } = useMutation(
    trpc.worktrees.analyzeConflict.mutationOptions()
  )
  const { editorThemeId, contentVariant } = useTheme()
  const { editorFontSize } = useAppearance()
  const cmThemeExt = useMemo(
    () =>
      buildCodeMirrorTheme(
        getThemeEditorColors(editorThemeId, contentVariant),
        contentVariant === 'dark'
      ),
    [editorThemeId, contentVariant]
  )
  const sizeTheme = useMemo(
    () =>
      EditorView.theme({
        '&': { height: '100%', fontSize: `${editorFontSize}px` },
        '.cm-scroller': { overflow: 'auto' },
        '.cm-content': { fontFamily: 'ui-monospace, monospace' }
      }),
    [editorFontSize]
  )
  const contentQuery = useQuery(
    trpc.worktrees.getConflictContent.queryOptions({ repoPath, filePath })
  )
  const content = contentQuery.data ?? null
  const [analysis, setAnalysis] = useState<ConflictAnalysis | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [resolved, setResolved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [visiblePanels, setVisiblePanels] = useState<Record<PanelId, boolean>>({
    base: false,
    ours: true,
    theirs: true
  })
  const editorRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  // Theme + font size are reconfigured live (below) — a rebuild would drop edits.
  const [themeComp] = useState(() => new Compartment())
  const [sizeComp] = useState(() => new Compartment())

  const labels = resolveLabels(branchContext)

  const togglePanel = useCallback((id: PanelId) => {
    setVisiblePanels((prev) => ({ ...prev, [id]: !prev[id] }))
  }, [])

  // Styles as of creation; later changes go through the compartments.
  const readInitialStyles = useEffectEvent(() => [sizeComp.of(sizeTheme), themeComp.of(cmThemeExt)])

  // Init CodeMirror editor
  useEffect(() => {
    if (!editorRef.current || !content?.merged) return

    const state = EditorState.create({
      doc: content.merged,
      extensions: [basicSetup, javascript(), ...readInitialStyles()]
    })

    const view = new EditorView({ state, parent: editorRef.current })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [content?.merged])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: [sizeComp.reconfigure(sizeTheme), themeComp.reconfigure(cmThemeExt)]
    })
  }, [sizeTheme, cmThemeExt, sizeComp, themeComp])

  const setEditorContent = useCallback((text: string) => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text }
    })
  }, [])

  const getEditorContent = useCallback((): string => {
    return viewRef.current?.state.doc.toString() ?? ''
  }, [])

  const resolveWithContent = useCallback(
    async (text: string) => {
      setError(null)
      try {
        await writeResolvedFile({ repoPath, filePath, content: text })
        await stageFile({ path: repoPath, filePath })
        setResolved(true)
        onResolved()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [repoPath, filePath, onResolved, writeResolvedFile, stageFile]
  )

  const handleAcceptOurs = useCallback(async () => {
    if (!content?.ours) return
    setEditorContent(content.ours)
    await resolveWithContent(content.ours)
  }, [content, setEditorContent, resolveWithContent])

  const handleAcceptTheirs = useCallback(async () => {
    if (!content?.theirs) return
    setEditorContent(content.theirs)
    await resolveWithContent(content.theirs)
  }, [content, setEditorContent, resolveWithContent])

  const handleApplySuggestion = useCallback(async () => {
    if (!analysis?.suggestion) return
    setEditorContent(analysis.suggestion)
    await resolveWithContent(analysis.suggestion)
  }, [analysis, setEditorContent, resolveWithContent])

  const handleMarkResolved = useCallback(async () => {
    const text = getEditorContent()
    await resolveWithContent(text)
  }, [getEditorContent, resolveWithContent])

  const handleAnalyze = useCallback(async () => {
    if (!content) return
    setAnalyzing(true)
    setError(null)
    try {
      const result = await analyzeConflict({
        mode: agentId,
        filePath,
        base: content.base,
        ours: content.ours,
        theirs: content.theirs
      })
      setAnalysis(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setAnalyzing(false)
    }
  }, [content, agentId, filePath, analyzeConflict])

  if (!content) {
    return (
      <div className="h-full flex items-center justify-center">
        <p className="text-xs text-muted-foreground">Loading...</p>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col">
      {/* Toolbar */}
      <div className="shrink-0 px-4 py-2 border-b flex items-center gap-2 flex-wrap">
        <span className="text-xs font-mono text-muted-foreground mr-auto">{filePath}</span>

        {/* Panel toggles */}
        <div className="flex items-center gap-0.5 border rounded-md p-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                className={cn(
                  'px-2 py-0.5 text-[10px] font-medium rounded transition-colors',
                  visiblePanels.base
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                onClick={() => togglePanel('base')}
              >
                Base
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs">
              Common ancestor — what both branches started from
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                className={cn(
                  'px-2 py-0.5 text-[10px] font-medium rounded transition-colors',
                  visiblePanels.ours
                    ? 'bg-blue-500/20 text-blue-400'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                onClick={() => togglePanel('ours')}
              >
                {labels.oursLabel}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs max-w-xs">
              {labels.oursDesc}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                className={cn(
                  'px-2 py-0.5 text-[10px] font-medium rounded transition-colors',
                  visiblePanels.theirs
                    ? 'bg-yellow-500/20 text-yellow-400'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                onClick={() => togglePanel('theirs')}
              >
                {labels.theirsLabel}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs max-w-xs">
              {labels.theirsDesc}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="w-px h-4 bg-border" />

        <Button
          variant="outline"
          size="sm"
          className="gap-1 h-7 text-xs"
          onClick={handleAcceptOurs}
          disabled={resolved || !content.ours}
        >
          <ArrowLeft className="h-3 w-3" /> Accept {labels.oursLabel}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="gap-1 h-7 text-xs"
          onClick={handleAcceptTheirs}
          disabled={resolved || !content.theirs}
        >
          Accept {labels.theirsLabel} <ArrowRight className="h-3 w-3" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="gap-1 h-7 text-xs"
          onClick={handleAnalyze}
          disabled={analyzing}
        >
          <Sparkles className="h-3 w-3" />
          {analyzing ? 'Analyzing...' : 'Analyze with AI'}
        </Button>
        {analysis?.suggestion && (
          <Button
            variant="outline"
            size="sm"
            className="gap-1 h-7 text-xs"
            onClick={handleApplySuggestion}
            disabled={resolved}
          >
            Apply AI Suggestion
          </Button>
        )}
        <Button
          size="sm"
          className="gap-1 h-7 text-xs"
          onClick={handleMarkResolved}
          disabled={resolved}
        >
          <Check className="h-3 w-3" /> Mark Resolved
        </Button>
      </div>

      {error && <div className="px-4 py-1 bg-destructive/10 text-destructive text-xs">{error}</div>}

      {resolved && (
        <div className="px-4 py-1 bg-green-500/10 text-green-600 dark:text-green-400 text-xs">
          File resolved and staged
        </div>
      )}

      {/* AI analysis summary */}
      {analysis && (
        <div className="shrink-0 px-4 py-2 border-b bg-muted/30">
          <p className="text-xs font-medium text-muted-foreground mb-1">AI Analysis</p>
          <p className="text-xs">{analysis.summary}</p>
        </div>
      )}

      {/* Panes — visible panels share width equally, result always visible */}
      <div className="flex-1 min-h-0 flex">
        {/* Base (read-only, hidden by default) */}
        {visiblePanels.base && (
          <div className="flex-1 min-w-0 border-r overflow-auto">
            <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground uppercase bg-muted/30 border-b sticky top-0 flex items-center gap-1">
              <Layers className="h-3 w-3" />
              Base (common ancestor)
            </div>
            <pre className="p-2 text-xs font-mono whitespace-pre-wrap break-words">
              {content.base ?? '(file did not exist)'}
            </pre>
          </div>
        )}

        {/* Ours (read-only) */}
        {visiblePanels.ours && (
          <div className="flex-1 min-w-0 border-r overflow-auto">
            <div className="px-2 py-1 text-[10px] font-medium uppercase bg-blue-500/10 border-b sticky top-0 flex items-center gap-1.5">
              <span className="text-blue-400">{labels.oursLabel}</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-2.5 w-2.5 text-muted-foreground cursor-help" />
                </TooltipTrigger>
                <TooltipContent side="bottom" className="text-xs max-w-xs">
                  {labels.oursDesc}
                </TooltipContent>
              </Tooltip>
            </div>
            <pre className="p-2 text-xs font-mono whitespace-pre-wrap break-words">
              {content.ours ?? '(file did not exist)'}
            </pre>
          </div>
        )}

        {/* Editor (editable result — always visible) */}
        <div className="flex-1 min-w-0 border-r flex flex-col">
          <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground uppercase bg-purple-500/10 border-b sticky top-0">
            Result (edit to resolve)
          </div>
          <div ref={editorRef} className="flex-1 min-h-0 overflow-auto" />
        </div>

        {/* Theirs (read-only) */}
        {visiblePanels.theirs && (
          <div className="flex-1 min-w-0 overflow-auto">
            <div className="px-2 py-1 text-[10px] font-medium uppercase bg-yellow-500/10 border-b sticky top-0 flex items-center gap-1.5">
              <span className="text-yellow-400">{labels.theirsLabel}</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-2.5 w-2.5 text-muted-foreground cursor-help" />
                </TooltipTrigger>
                <TooltipContent side="bottom" className="text-xs max-w-xs">
                  {labels.theirsDesc}
                </TooltipContent>
              </Tooltip>
            </div>
            <pre className="p-2 text-xs font-mono whitespace-pre-wrap break-words">
              {content.theirs ?? '(file did not exist)'}
            </pre>
          </div>
        )}
      </div>
    </div>
  )
}

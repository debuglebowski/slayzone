import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button, MountWhenOpened, cn, useStableCallback } from '@slayzone/ui'
import type { GhPullRequest } from '../../shared/types'
import {
  buildActivity,
  foldAll,
  isFoldable,
  isFolded,
  sinceLastReview,
  unresolvedCount,
  type ActivityFolds
} from './pr-view-model'
import { showSinceReview } from './SinceReview'
import { PrCommitsTab } from './PrCommitsTab'
import { PrDiffTab } from './PrDiffTab'
import { PrHeader, type PrTab } from './PrHeader'
import { PrOverview } from './PrOverview'
import { PrSidebar } from './PrSidebar'
import { usePrView, usePrViewPrefs } from './usePrView'

export type PrViewProps = {
  pr: GhPullRequest
  projectPath: string
  visible: boolean
  /** Manually linked PR: offer to drop the link. */
  onUnlink?: () => void
  /** PR resolved from the branch (nothing linked): offer to link a different one instead. */
  onLinkOther?: () => void
  onRefreshPr: () => Promise<void>
  /** The task whose PR this is: offers Watch PR. None for a project's PR. */
  taskId?: string
}

/**
 * A task's pull request: header (actions), then Overview (description,
 * activity, and the details sidebar), Diff, and Commits. Narrow panels move
 * the sidebar above the content as a collapsible Details section. Needs the hub's
 * 'pr-detail' procedures (`PrView` checks).
 */
export function PrViewPanel({
  pr,
  projectPath,
  visible,
  onUnlink,
  onLinkOther,
  onRefreshPr,
  taskId
}: PrViewProps) {
  const { detail, detailError, detailLoading, partial, partialError, timeline, actions, pending } =
    usePrView({
      pr,
      projectPath,
      visible,
      onRefreshPr
    })
  const [prefs, setPrefs] = usePrViewPrefs()
  const [tab, setTab] = useState<PrTab>('overview')
  const [selectedCommits, setSelectedCommits] = useState<Set<string> | null>(null)
  // "Since my last review": null = not picked (on by default while there is a range).
  const [sinceReviewPicked, setSinceReviewPicked] = useState<boolean | null>(null)
  const since = detail ? sinceLastReview(detail) : null
  const sinceReviewShown = showSinceReview(sinceReviewPicked, since)
  const [focusPath, setFocusPath] = useState<string | null>(null)
  const clearFocus = useStableCallback(() => setFocusPath(null))

  // Conversation card folds. The opening card's fold is the persisted
  // "description open" pref; every other card's lives here.
  const [cardFolds, setCardFolds] = useState<ActivityFolds>({})
  const entries = detail ? buildActivity(detail, timeline, detail.threads) : []
  const folds: ActivityFolds = { ...cardFolds, opened: !prefs.descriptionOpen }
  const setFold = (key: string, folded: boolean) => {
    if (key === 'opened') setPrefs({ descriptionOpen: !folded })
    else setCardFolds((prev) => ({ ...prev, [key]: folded }))
  }
  const anyOpen = entries.filter(isFoldable).some((e) => !isFolded(e, folds))
  const toggleAll = () => {
    const { opened, ...rest } = foldAll(entries, anyOpen)
    setCardFolds(rest)
    if (opened !== undefined) setPrefs({ descriptionOpen: !opened })
  }

  const selectCommits = (sel: Set<string> | null) => {
    setSinceReviewPicked(false)
    setSelectedCommits(sel)
  }
  const pickSinceReview = (on: boolean) => {
    setSinceReviewPicked(on)
    setSelectedCommits(null)
  }
  const viewInDiff = (path: string) => {
    selectCommits(null)
    setFocusPath(path)
    setTab('diff')
  }
  const openCommit = (oid: string) => {
    selectCommits(new Set([oid]))
    setTab('diff')
  }

  return (
    <div
      data-testid="pr-view"
      className="@container/pr flex h-full flex-col overflow-hidden bg-surface-1"
    >
      <PrHeader
        pr={pr}
        detail={detail}
        tab={tab}
        onTab={setTab}
        unresolved={detail ? unresolvedCount(detail.threads) : 0}
        since={since}
        foldControl={
          tab === 'overview' && entries.some(isFoldable) ? { anyOpen, onToggle: toggleAll } : null
        }
        partial={partial ? { error: partialError } : null}
        actions={actions}
        pending={pending}
        onUnlink={onUnlink}
        onLinkOther={onLinkOther}
        taskId={taskId}
      />
      <div className="relative min-h-0 flex-1">
        {!detail ? (
          <div className="flex h-full items-center justify-center p-6">
            {detailLoading || !detailError ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : (
              <div className="max-w-sm space-y-3 text-center">
                <div className="flex items-center justify-center gap-2 text-sm text-warning">
                  <AlertTriangle className="h-4 w-4" />
                  Couldn't load the pull request
                </div>
                <p className="text-xs text-muted-foreground">{detailError.message}</p>
                <Button variant="outline" size="sm" onClick={() => void actions.refresh()}>
                  Retry
                </Button>
              </div>
            )}
          </div>
        ) : (
          <>
            <Pane active={tab === 'overview'}>
              <div className="grid min-h-full grid-cols-[minmax(0,1fr)_280px] @max-[640px]/pr:grid-cols-1 @max-[640px]/pr:content-start">
                <PrOverview
                  detail={detail}
                  entries={entries}
                  folds={folds}
                  onFold={setFold}
                  actions={actions}
                  commenting={pending.comment}
                  onViewInDiff={viewInDiff}
                />
                <PrSidebar
                  detail={detail}
                  since={since}
                  actions={actions}
                  updatingBranch={pending.updateBranch}
                  open={prefs.detailsOpen}
                  onToggle={() => setPrefs({ detailsOpen: !prefs.detailsOpen })}
                />
              </div>
            </Pane>
            <MountWhenOpened open={tab === 'diff'}>
              <Pane active={tab === 'diff'}>
                <PrDiffTab
                  detail={detail}
                  projectPath={projectPath}
                  prefs={prefs}
                  setPrefs={setPrefs}
                  actions={actions}
                  selectedCommits={selectedCommits}
                  onSelectCommits={selectCommits}
                  since={since}
                  sinceReviewShown={sinceReviewShown}
                  onPickSinceReview={pickSinceReview}
                  focusPath={focusPath}
                  onFocused={clearFocus}
                />
              </Pane>
            </MountWhenOpened>
            <MountWhenOpened open={tab === 'commits'}>
              <Pane active={tab === 'commits'}>
                <PrCommitsTab detail={detail} onOpenCommit={openCommit} />
              </Pane>
            </MountWhenOpened>
          </>
        )}
      </div>
    </div>
  )
}

/** A tab's own scroller; inactive ones stay mounted (scroll kept), hidden. */
function Pane({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <div
      role="tabpanel"
      hidden={!active}
      className={cn('absolute inset-0 overflow-y-auto', !active && 'hidden')}
    >
      {children}
    </div>
  )
}

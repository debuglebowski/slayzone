import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button, MountWhenOpened, cn, useStableCallback } from '@slayzone/ui'
import type { GhPullRequest } from '../../shared/types'
import { unresolvedCount } from './pr-view-model'
import { PrCommitsTab } from './PrCommitsTab'
import { PrDiffTab } from './PrDiffTab'
import { PrHeader, type PrTab } from './PrHeader'
import { PrOverview } from './PrOverview'
import { PrSidebar } from './PrSidebar'
import { usePrView, usePrViewPrefs } from './usePrView'

/**
 * A task's pull request: header (actions), then Overview (description,
 * activity, and the details sidebar), Diff, and Commits. Narrow panels move
 * the sidebar above the content as a collapsible Details section.
 */
export function PrView({
  pr,
  projectPath,
  visible,
  onUnlink,
  onLinkOther,
  onRefreshPr
}: {
  pr: GhPullRequest
  projectPath: string
  visible: boolean
  /** Manually linked PR: offer to drop the link. */
  onUnlink?: () => void
  /** PR resolved from the branch (nothing linked): offer to link a different one instead. */
  onLinkOther?: () => void
  onRefreshPr: () => Promise<void>
}) {
  const { detail, detailError, detailLoading, timeline, actions, pending } = usePrView({
    pr,
    projectPath,
    visible,
    onRefreshPr
  })
  const [prefs, setPrefs] = usePrViewPrefs()
  const [tab, setTab] = useState<PrTab>('overview')
  const [selectedCommits, setSelectedCommits] = useState<Set<string> | null>(null)
  const [focusPath, setFocusPath] = useState<string | null>(null)
  const clearFocus = useStableCallback(() => setFocusPath(null))

  const viewInDiff = (path: string) => {
    setSelectedCommits(null)
    setFocusPath(path)
    setTab('diff')
  }
  const openCommit = (oid: string) => {
    setSelectedCommits(new Set([oid]))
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
        actions={actions}
        pending={pending}
        onUnlink={onUnlink}
        onLinkOther={onLinkOther}
      />
      <div className="relative min-h-0 flex-1 border-t border-border">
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
              <div className="grid grid-cols-[minmax(0,1fr)_260px] @max-[640px]/pr:grid-cols-1">
                <PrOverview
                  detail={detail}
                  timeline={timeline}
                  prefs={prefs}
                  setPrefs={setPrefs}
                  actions={actions}
                  commenting={pending.comment}
                  onViewInDiff={viewInDiff}
                />
                <PrSidebar
                  detail={detail}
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
                  onSelectCommits={setSelectedCommits}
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

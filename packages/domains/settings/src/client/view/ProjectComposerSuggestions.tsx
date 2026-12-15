import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { COMPOSER_SUGGESTIONS_SETTING } from '@slayzone/terminal-contracts'
import { Button, cn, toast } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { ComposerSuggestionsEditor } from './ComposerSuggestionsEditor'
import { ComposerSuggestionsPreview } from './ComposerSuggestionsPreview'

/**
 * The project's composer suggestions: the hub's list until edited, then the
 * project's own (an emptied list too: no badges here), until reset to the hub's.
 */
export function ProjectComposerSuggestions({ projectId }: { projectId: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = COMPOSER_SUGGESTIONS_SETTING
  const effective = useQuery(trpc.settings.effective.queryOptions({ key, projectId }))
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries(trpc.settings.effective.queryFilter()),
      queryClient.invalidateQueries(trpc.settings.overridesOfKey.queryFilter())
    ])
  const onError = (err: { message: string }) => toast.error(`Could not save: ${err.message}`)
  const set = useMutation(
    trpc.settings.setProjectOverride.mutationOptions({ onSuccess: invalidate, onError })
  )
  const clear = useMutation(
    trpc.settings.clearProjectOverride.mutationOptions({ onSuccess: invalidate, onError })
  )
  const data = effective.data
  const own = data?.source === 'project'
  const locked = !!data?.locked
  return (
    <div className="space-y-3 px-4 py-3" data-testid={`project-override-${key}`}>
      <div className="min-w-0 space-y-1">
        <div className="text-sm">Composer suggestions</div>
        <div className="text-xs text-muted-foreground">
          Badges above the chat composer; a click sends the prompt. Editing sets this project's own
          list.
        </div>
        {data && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span
              className={cn(
                'rounded-full border px-2 leading-5',
                own ? 'border-primary/50 text-foreground' : ''
              )}
              data-testid="composer-suggestions-source"
            >
              {locked
                ? 'Locked by hub'
                : own
                  ? 'Set for this project'
                  : data.source === 'hub'
                    ? 'From hub'
                    : 'None set on hub'}
            </span>
            {own && !locked && (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs text-muted-foreground"
                onClick={() => clear.mutate({ projectId, key })}
                data-testid="composer-suggestions-reset"
              >
                Reset to hub
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="max-w-2xl space-y-3">
        <ComposerSuggestionsPreview value={data?.value} />
        <ComposerSuggestionsEditor
          value={data === undefined ? undefined : data.value}
          disabled={locked || !data}
          onSave={(value) => set.mutate({ projectId, key, value })}
        />
      </div>
    </div>
  )
}

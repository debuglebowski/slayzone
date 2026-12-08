import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Label, toast } from '@slayzone/ui'
import { COMPOSER_SUGGESTIONS_SETTING } from '@slayzone/terminal-contracts'
import { useTRPC } from '../trpc'
import { OverrideCount } from '../view/OverrideCount'
import { ComposerSuggestionsEditor } from '../view/ComposerSuggestionsEditor'

/**
 * A hub's composer suggestions: the prompt badges above every chat composer of the
 * hub's projects, unless a project sets its own list (its Agents tab).
 */
export function ComposerSuggestionsHubSettings() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const key = COMPOSER_SUGGESTIONS_SETTING
  const query = useQuery(trpc.settings.get.queryOptions({ key }))
  const { mutate } = useMutation(
    trpc.settings.set.mutationOptions({
      // Open chats read the value through `settings.effective`.
      onSuccess: () => queryClient.invalidateQueries(trpc.settings.effective.queryFilter()),
      onError: (err) => toast.error(`Could not save: ${err.message}`)
    })
  )
  return (
    <div className="space-y-3" data-testid="composer-suggestions-hub-settings">
      <Label className="text-base font-semibold">Composer suggestions</Label>
      <div className="grid grid-cols-[180px_minmax(0,1fr)] items-start gap-3">
        <span className="flex flex-col items-start gap-1">
          <span className="text-sm text-muted-foreground">Suggestions</span>
          <OverrideCount settingKey={key} />
        </span>
        <div className="max-w-xl space-y-2">
          <p className="text-xs text-muted-foreground">
            Badges above the chat composer; a click sends the prompt. Shown when the agent is idle.
            "New chat only" badges show until the chat's first message.
          </p>
          <ComposerSuggestionsEditor
            value={query.data}
            onSave={(value) => mutate({ key, value })}
          />
        </div>
      </div>
    </div>
  )
}

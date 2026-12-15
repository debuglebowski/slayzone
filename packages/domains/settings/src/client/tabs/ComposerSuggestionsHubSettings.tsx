import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '@slayzone/ui'
import { ArrowUp, MessageSquareText } from 'lucide-react'
import {
  COMPOSER_SUGGESTIONS_SETTING,
  parseComposerSuggestions
} from '@slayzone/terminal-contracts'
import { ComposerSuggestionBadges } from '@slayzone/task-terminals'
import { useTRPC } from '../trpc'
import { OverrideCount } from '../view/OverrideCount'
import { ComposerSuggestionsEditor } from '../view/ComposerSuggestionsEditor'
import { SettingsCard } from './SettingsCard'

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
  const badges = parseComposerSuggestions(query.data)
  return (
    <SettingsCard
      icon={<MessageSquareText />}
      title="Composer suggestions"
      description={
        <p
          title={
            'Shown when the agent is idle. "New chat only" badges show until the chat\'s first message.'
          }
        >
          Badges above the chat composer; a click sends the prompt
        </p>
      }
      footer={<OverrideCount settingKey={key} />}
      testId="composer-suggestions-hub-settings"
    >
      <div className="space-y-4">
        <div
          className="rounded-lg border border-dashed bg-surface-1 p-3"
          data-testid="composer-suggestions-preview"
        >
          {badges.length > 0 ? (
            <ComposerSuggestionBadges suggestions={badges} onPick={() => undefined} />
          ) : (
            <p className="mb-1.5 px-1 text-xs text-muted-foreground">No badges yet</p>
          )}
          <div className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm text-muted-foreground">
            <span className="flex-1">Message the agent…</span>
            <ArrowUp className="size-4" />
          </div>
        </div>
        <ComposerSuggestionsEditor value={query.data} onSave={(value) => mutate({ key, value })} />
      </div>
    </SettingsCard>
  )
}

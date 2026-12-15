import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '@slayzone/ui'
import { MessageSquareText } from 'lucide-react'
import { COMPOSER_SUGGESTIONS_SETTING } from '@slayzone/terminal-contracts'
import { useTRPC } from '../trpc'
import { OverrideCount } from '../view/OverrideCount'
import { ComposerSuggestionsEditor } from '../view/ComposerSuggestionsEditor'
import { ComposerSuggestionsPreview } from '../view/ComposerSuggestionsPreview'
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
  return (
    <SettingsCard
      icon={<MessageSquareText />}
      title="Composer suggestions"
      description={
        <p
          title={
            'Shown when the agent is idle. "New chat only" badges show until the chat\'s first message, "Chats with messages" ones from then on.'
          }
        >
          Badges above the chat composer; a click sends the prompt
        </p>
      }
      footer={<OverrideCount settingKey={key} />}
      testId="composer-suggestions-hub-settings"
    >
      <div className="space-y-4">
        <ComposerSuggestionsPreview value={query.data} />
        <ComposerSuggestionsEditor value={query.data} onSave={(value) => mutate({ key, value })} />
      </div>
    </SettingsCard>
  )
}

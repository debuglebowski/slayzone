import { useState } from 'react'
import { ArrowUp, Eye } from 'lucide-react'
import { SegmentedControl } from '@slayzone/ui'
import { parseComposerSuggestions, visibleComposerSuggestions } from '@slayzone/terminal-contracts'
import { ComposerSuggestionBadges } from '@slayzone/task-terminals'

type ChatState = 'new-chat' | 'has-messages'

/** Two made-up turns for the "Chat with messages" preview. */
const SAMPLE_TURNS: Array<{ from: 'user' | 'agent'; text: string }> = [
  { from: 'user', text: 'Fix the flaky login test' },
  { from: 'agent', text: 'Fixed: the test now waits for the redirect. All tests pass.' }
]

/**
 * A mock chat showing the badges of `value` (the stored setting) the way a chat
 * shows them, in a new chat or in one with messages. Inert: nothing in it can be
 * clicked or focused.
 */
export function ComposerSuggestionsPreview({ value }: { value: string | null | undefined }) {
  const [state, setState] = useState<ChatState>('new-chat')
  const hasMessages = state === 'has-messages'
  const badges = visibleComposerSuggestions(parseComposerSuggestions(value), {
    hasMessages,
    busy: false,
    blocked: false,
    questionOpen: false
  })

  return (
    <div
      className="overflow-hidden rounded-lg border bg-surface-1"
      data-testid="composer-suggestions-preview"
    >
      <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          <Eye className="size-3.5" />
          Preview
        </span>
        <SegmentedControl
          label="Preview chat"
          value={state}
          options={[
            ['new-chat', 'New chat'],
            ['has-messages', 'Chat with messages']
          ]}
          onChange={setState}
          testIdPrefix="composer-suggestions-preview-state"
        />
      </div>
      <div
        inert
        className="space-y-3 bg-background px-4 pt-4 pb-3 select-none"
        data-testid="composer-suggestions-preview-chat"
      >
        {hasMessages ? (
          <div className="space-y-2.5">
            {SAMPLE_TURNS.map((t) =>
              t.from === 'user' ? (
                <div key={t.text} className="flex justify-end">
                  <p
                    className="max-w-[75%] rounded-2xl rounded-br-md bg-surface-3 px-3 py-1.5 text-sm"
                    data-testid="composer-suggestions-preview-message"
                  >
                    {t.text}
                  </p>
                </div>
              ) : (
                <p
                  key={t.text}
                  className="max-w-[85%] text-sm text-foreground"
                  data-testid="composer-suggestions-preview-message"
                >
                  {t.text}
                </p>
              )
            )}
          </div>
        ) : (
          <p className="py-3 text-center text-xs text-muted-foreground">No messages yet</p>
        )}
        <div>
          {badges.length > 0 ? (
            <ComposerSuggestionBadges suggestions={badges} onPick={() => undefined} />
          ) : (
            <p
              className="mb-1.5 px-1 text-xs text-muted-foreground italic"
              data-testid="composer-suggestions-preview-none"
            >
              No badges in this chat
            </p>
          )}
          <div className="flex items-center gap-2 rounded-xl border bg-surface-1 px-3 py-2.5 text-sm text-muted-foreground">
            <span className="flex-1">Message the agent…</span>
            <span className="flex size-6 items-center justify-center rounded-full bg-muted">
              <ArrowUp className="size-3.5" />
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The composer's suggestion badges: one per suggestion given, a tap sends its prompt. */
import type { ComposerSuggestion } from '@slayzone/terminal-contracts'
import { render, screen, userEvent } from '@testing-library/react-native'
import { Composer } from './Composer'
import type { ChatComposer } from './useChatComposer'

jest.mock('../ui-kit/Glass', () => ({ Glass: () => null }))
jest.mock('../ui-kit/Chrome', () => ({ BottomSheet: () => null }))

function composer(): ChatComposer {
  return {
    draft: '',
    setDraft: jest.fn(),
    attachments: [],
    removeAttachment: jest.fn(),
    addAttachments: jest.fn(),
    menu: null,
    pick: jest.fn(),
    send: jest.fn(),
    sendSuggestion: jest.fn(),
    stop: jest.fn(),
    canSend: false
  }
}

const SUGGESTIONS: ComposerSuggestion[] = [
  { id: 'a', label: 'Review', prompt: 'Review the diff', showIn: 'always' },
  { id: 'b', label: 'Plan', prompt: 'Make a plan', showIn: 'new-chat' }
]

function show(c: ChatComposer, suggestions?: ComposerSuggestion[]) {
  return render(
    <Composer
      composer={c}
      queued={[]}
      onRemoveQueued={jest.fn()}
      inFlight={false}
      disabled={false}
      placeholder="Message"
      {...(suggestions ? { suggestions } : {})}
    />
  )
}

it('shows a badge per suggestion; a tap sends its prompt', async () => {
  const c = composer()
  await show(c, SUGGESTIONS)
  expect(screen.getByTestId('chat-composer-suggestions')).toBeTruthy()
  expect(screen.getByText('Review')).toBeTruthy()
  expect(screen.getByText('Plan')).toBeTruthy()
  await userEvent.setup().press(screen.getByTestId('chat-composer-suggestion-b'))
  expect(c.sendSuggestion).toHaveBeenCalledWith('Make a plan')
  expect(c.setDraft).not.toHaveBeenCalled()
})

it('shows no badge row without suggestions', async () => {
  await show(composer())
  expect(screen.queryByTestId('chat-composer-suggestions')).toBeNull()
})

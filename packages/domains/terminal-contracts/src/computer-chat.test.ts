import { expect, test } from 'vitest'
import {
  CHAT_UNAVAILABLE_TITLE,
  chatAvailabilityMessage,
  chatUnavailableDetail,
  chatWaitMessage,
  chatUnavailableMessage
} from './computer-chat'

test('a surviving connection being confirmed is reconnecting rather than known offline', () => {
  expect(
    chatAvailabilityMessage({
      state: 'offline',
      recovering: true,
      computer: { id: 'pc', name: 'local-computer' }
    })?.title
  ).toBe('Reconnecting to local-computer')
})

test('unavailable explains its reason code; the title is never repeated', () => {
  expect(
    chatAvailabilityMessage({
      state: 'unavailable',
      computer: { id: 'gone', name: 'Computer' },
      reason: chatUnavailableDetail('computer-removed'),
      reasonCode: 'computer-removed'
    })
  ).toEqual({
    title: 'Chat history unavailable',
    detail:
      'Its computer was removed. Connect a computer that holds this chat (e.g. the same machine re-enrolled with its chat data) to restore it.'
  })
  expect(
    chatAvailabilityMessage({
      state: 'unavailable',
      computer: { id: 'pc', name: 'laptop' },
      reasonCode: 'not-returned'
    })?.detail
  ).toMatch(/^laptop did not return this conversation/)
})

test('a hub without reason codes: its title-free reason is shown as sent, else the generic one', () => {
  expect(
    chatAvailabilityMessage({
      state: 'unavailable',
      computer: { id: 'gone', name: 'Computer' },
      reason: 'Its computer was removed.'
    })?.detail
  ).toBe('Its computer was removed.')
  expect(
    chatAvailabilityMessage({ state: 'unavailable', computer: { id: 'pc', name: 'laptop' } })
      ?.detail
  ).toMatch(/^laptop did not return this conversation/)
})

test('as an error: the title, then the detail (the removed text as before v215)', () => {
  expect(chatUnavailableMessage('computer-removed')).toBe(
    'Chat history unavailable. Its computer was removed. Connect a computer that holds this chat (e.g. the same machine re-enrolled with its chat data) to restore it.'
  )
  expect(chatUnavailableMessage('not-returned')).toBe(
    `${CHAT_UNAVAILABLE_TITLE}. ${chatUnavailableDetail('not-returned')}`
  )
})

test('a chat waiting on its computer says what it waits on, and for how long', () => {
  const computer = { id: 'pc', name: 'Mac mini' }
  const waiting = (waitProgress?: Parameters<typeof chatWaitMessage>[0]['waitProgress']) => ({
    state: 'offline' as const,
    computer,
    historyWaiting: true as const,
    ...(waitProgress ? { waitProgress } : {})
  })
  // An older hub sends no progress: the old line.
  expect(chatWaitMessage(waiting(), 0)).toBe('Waiting for computer…')
  expect(chatWaitMessage(waiting({ phase: 'starting', elapsedMs: 400 }), 0)).toBe(
    'Starting Mac mini…'
  )
  // Seconds count on from the answer, between polls.
  expect(chatWaitMessage(waiting({ phase: 'starting', elapsedMs: 11_200 }), 1_000)).toBe(
    'Starting Mac mini… 12s'
  )
  expect(
    chatWaitMessage(waiting({ phase: 'recovering', step: 'checking', elapsedMs: 3_000 }), 0)
  ).toBe('Checking chats on Mac mini… 3s')
  expect(
    chatWaitMessage(
      waiting({ phase: 'recovering', step: 'moving', done: 2, total: 7, elapsedMs: 5_000 }),
      0
    )
  ).toBe('Moving chats to Mac mini: 2 of 7… 5s')
  expect(
    chatWaitMessage(waiting({ phase: 'recovering', step: 'syncing', elapsedMs: 9_000 }), 0)
  ).toBe('Syncing chat history from Mac mini… 9s')
  expect(
    chatWaitMessage(waiting({ phase: 'recovering', step: 'finishing', elapsedMs: 0 }), 0)
  ).toBe('Finishing on Mac mini…')
  expect(
    chatWaitMessage({ ...waiting({ phase: 'starting', elapsedMs: 0 }), computer: null }, 0)
  ).toBe('Starting its computer…')
})

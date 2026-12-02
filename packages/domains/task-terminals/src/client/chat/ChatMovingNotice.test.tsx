// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ChatMovingNotice } from './ChatMovingNotice'
import type { ChatTaskMove } from './task-move-context'
afterEach(cleanup)

const REFUSED =
  'This task is being moved to another computer. Wait for the move to finish, or cancel it.'
const base: ChatTaskMove = {
  to: 'computer',
  destination: null,
  step: null,
  progress: null,
  bytes: null,
  failed: null
}

test('a move this app watches: where it goes, the step, how far — no failure, no Retry', () => {
  render(
    <ChatMovingNotice
      move={{
        ...base,
        destination: 'Studio Mac',
        step: 'Copying agent history',
        progress: { done: 3, total: 7 }
      }}
      placement="bottom"
      error={REFUSED}
    />
  )
  expect(screen.getByTestId('chat-open-moving')).toBeTruthy()
  expect(screen.getByText('Moving to Studio Mac…')).toBeTruthy()
  expect(screen.getByText(/Copying agent history/)).toBeTruthy()
  expect(screen.getByText(/step 4 of 7/)).toBeTruthy()
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('43')
  expect(screen.getByText(/opens again by itself when the move finishes/)).toBeTruthy()
  expect(screen.queryByText('Couldn’t open this chat')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(screen.queryByText(REFUSED)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Details' }))
  expect(screen.getByText(REFUSED)).toBeTruthy()
})

test('only the hub code known: says where by kind', () => {
  render(<ChatMovingNotice move={{ ...base, to: 'hub' }} placement="center" error={REFUSED} />)
  expect(screen.getByText('Moving to another hub…')).toBeTruthy()
  expect(screen.queryByRole('progressbar')).toBeNull()
})

test('the chat opened before the move: no Details', () => {
  render(<ChatMovingNotice move={base} placement="bottom" />)
  expect(screen.getByText('Moving to another computer…')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
})

test('a stopped move: its error, Retry move and Cancel move', () => {
  const onRetry = vi.fn()
  const onCancel = vi.fn()
  render(
    <ChatMovingNotice
      move={{
        ...base,
        destination: 'Studio Mac',
        step: 'Copying files',
        failed: 'Destination offline',
        onRetry,
        onCancel
      }}
      placement="bottom"
    />
  )
  expect(screen.getByText('Move to Studio Mac stopped')).toBeTruthy()
  expect(screen.getByText('Destination offline')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Retry move' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel move' }))
  expect(onRetry).toHaveBeenCalledTimes(1)
  expect(onCancel).toHaveBeenCalledTimes(1)
})

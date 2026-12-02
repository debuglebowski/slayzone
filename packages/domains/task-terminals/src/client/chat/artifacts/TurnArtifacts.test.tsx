// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChatViewContext, defaultChatView, type ChatViewState } from '../ChatViewContext'
import { ChatArtifactCardContext, TurnArtifacts, type ChatArtifactCardProps } from './TurnArtifacts'

afterEach(cleanup)

function Card({ artifactRef }: ChatArtifactCardProps) {
  return <div data-testid="card">{artifactRef}</div>
}

function renderTurn(view: Partial<ChatViewState> = {}) {
  render(
    <ChatArtifactCardContext value={Card}>
      <ChatViewContext
        value={{ ...defaultChatView, taskId: 'task-1', onOpenArtifact: () => {}, ...view }}
      >
        <TurnArtifacts artifacts={[{ ref: 'aaaaaaaa', title: 'a.md', toolUseId: 't1' }]} />
      </ChatViewContext>
    </ChatArtifactCardContext>
  )
}

describe('TurnArtifacts', () => {
  it('shows a card per artifact the turn created', () => {
    renderTurn()
    expect(screen.getByTestId('card').textContent).toBe('aaaaaaaa')
  })

  it('sits behind an Artifacts toggle, open by default; closing it dismisses the cards', () => {
    renderTurn()
    const toggle = screen.getByRole('button', { name: /Artifacts/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toContain('1')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('card')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByTestId('card')).toBeTruthy()
  })

  it('shows none when the user turned inline artifacts off', () => {
    renderTurn({ showArtifacts: false })
    expect(screen.queryByTestId('card')).toBeNull()
    expect(screen.queryByRole('button', { name: /Artifacts/ })).toBeNull()
  })
})

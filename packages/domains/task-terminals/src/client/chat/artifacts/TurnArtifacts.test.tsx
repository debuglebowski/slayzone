// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChatViewContext, defaultChatView, type ChatViewState } from '../ChatViewContext'
import {
  ChatArtifactHostContext,
  TurnArtifacts,
  type ChatArtifactCardProps,
  type ChatArtifactHost
} from './TurnArtifacts'

afterEach(cleanup)

const cardProps: ChatArtifactCardProps[] = []

function Card(props: ChatArtifactCardProps) {
  cardProps.push(props)
  return (
    <div
      data-testid="card"
      data-expanded={String(props.expanded)}
      data-minimized={String(props.minimized)}
    >
      {props.artifactRef}
      <button type="button" onClick={() => props.onMinimizedChange(!props.minimized)}>
        minimize {props.artifactRef}
      </button>
      <button type="button" onClick={() => props.onExpandedChange(!props.expanded)}>
        expand {props.artifactRef}
      </button>
    </div>
  )
}

const ARTIFACTS = [
  { ref: 'aaaaaaaa', title: 'a.md', toolUseId: 't1' },
  { ref: 'bbbbbbbb', title: 'b.md', toolUseId: 't1' }
]

function renderTurn(view: Partial<ChatViewState> = {}, host: Partial<ChatArtifactHost> = {}) {
  cardProps.length = 0
  render(
    <ChatArtifactHostContext value={{ Card, ...host }}>
      <ChatViewContext
        value={{ ...defaultChatView, taskId: 'task-1', onOpenArtifact: () => {}, ...view }}
      >
        <TurnArtifacts artifacts={ARTIFACTS} />
      </ChatViewContext>
    </ChatArtifactHostContext>
  )
}

const toggle = () => screen.getByRole('button', { name: /Artifacts/ })

describe('TurnArtifacts', () => {
  it('shows a card per artifact the turn created', () => {
    renderTurn()
    expect(screen.getAllByTestId('card').map((c) => c.firstChild?.textContent)).toEqual([
      'aaaaaaaa',
      'bbbbbbbb'
    ])
  })

  it('sits behind an Artifacts toggle, open by default; closing it hides the cards', () => {
    renderTurn()
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(toggle().textContent).toContain('2')
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('card')).toBeNull()
    fireEvent.click(toggle())
    expect(screen.getAllByTestId('card')).toHaveLength(2)
  })

  it('each card minimizes on its own, and restores', () => {
    renderTurn()
    fireEvent.click(screen.getByRole('button', { name: 'minimize aaaaaaaa' }))
    const minimized = () => screen.getAllByTestId('card').map((c) => c.dataset.minimized)
    expect(minimized()).toEqual(['true', 'false'])
    expect(toggle().textContent).toContain('2')
    fireEvent.click(screen.getByRole('button', { name: 'minimize aaaaaaaa' }))
    expect(minimized()).toEqual(['false', 'false'])
  })

  it('each card expands on its own', () => {
    renderTurn()
    fireEvent.click(screen.getByRole('button', { name: 'expand bbbbbbbb' }))
    expect(screen.getAllByTestId('card').map((c) => c.dataset.expanded)).toEqual(['false', 'true'])
  })

  it('offers a new panel only when the host can add one', () => {
    renderTurn()
    expect(cardProps.at(-1)?.onOpenInNewPanel).toBeUndefined()
    const openInNewPanel = vi.fn()
    cleanup()
    renderTurn({}, { openInNewPanel })
    cardProps.at(-1)?.onOpenInNewPanel?.('x')
    expect(openInNewPanel).toHaveBeenCalledWith('x')
  })

  it('with "Open artifacts automatically" off, the toggle shows, closed', () => {
    renderTurn({ openArtifacts: false })
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('card')).toBeNull()
    fireEvent.click(toggle())
    expect(screen.getAllByTestId('card')).toHaveLength(2)
  })
})

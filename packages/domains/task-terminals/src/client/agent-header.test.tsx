// @vitest-environment jsdom
// Pins the agent header: every item is a ⋯ row with a pin toggle; a pinned one also
// shows on the header, in pin order (not item order); a header-hidden one stays in
// the menu only; a disabled row still pins.
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Pause, Power, Stethoscope } from 'lucide-react'
import { TooltipProvider } from '@slayzone/ui'
import { AgentHeaderBar, type AgentHeaderItem, type AgentHeaderPins } from './agent-header'

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
})
afterEach(cleanup)

const onPause = vi.fn()
const items: AgentHeaderItem[] = [
  {
    id: 'pause',
    section: 'run',
    label: 'Pause agent',
    icon: Pause,
    testId: 'agent-pause',
    onSelect: onPause
  },
  { id: 'power', section: 'run', label: 'Shut down agent', icon: Power, testId: 'power' },
  {
    id: 'doctor',
    section: 'diagnose',
    label: 'Doctor',
    icon: Stethoscope,
    testId: 'doctor',
    disabled: true
  }
]

function renderBar(pinned: string[], extra: Partial<AgentHeaderItem> = {}) {
  const pins: AgentHeaderPins = { pins: pinned, toggle: vi.fn(), move: vi.fn() }
  render(
    <TooltipProvider>
      <AgentHeaderBar
        items={items.map((i) => (i.id === 'pause' ? { ...i, ...extra } : i))}
        pins={pins}
        menuTestId="agent-menu"
      />
    </TooltipProvider>
  )
  return pins
}

function openMenu() {
  fireEvent.keyDown(screen.getByTestId('agent-menu'), { key: 'Enter' })
  return screen.getByRole('menu')
}

it('shows the pinned items on the header in pin order', () => {
  renderBar(['doctor', 'pause'])
  const shown = [...document.querySelectorAll('[data-agent-header-pin]')].map((el) =>
    el.getAttribute('data-agent-header-pin')
  )
  expect(shown).toEqual(['doctor', 'pause'])
  expect(screen.queryByTestId('power')).toBeNull()
  fireEvent.click(screen.getByTestId('agent-pause'))
  expect(onPause).toHaveBeenCalledOnce()
})

it('keeps a header-hidden item off the header', () => {
  renderBar(['pause'], { headerHidden: true })
  expect(screen.queryByTestId('agent-pause')).toBeNull()
})

it('lists every item in the menu, each pinnable, a disabled one too', () => {
  const pins = renderBar(['pause'])
  const menu = openMenu()
  for (const label of ['Pause agent', 'Shut down agent', 'Doctor']) {
    expect(within(menu).getByRole('menuitem', { name: new RegExp(label) })).toBeTruthy()
  }
  expect(within(menu).getByRole('button', { name: 'Unpin Pause agent from header' })).toBeTruthy()
  fireEvent.click(within(menu).getByRole('button', { name: 'Pin Doctor to header' }))
  expect(pins.toggle).toHaveBeenCalledWith('doctor')
})

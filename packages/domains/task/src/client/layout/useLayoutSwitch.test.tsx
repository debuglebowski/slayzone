// @vitest-environment jsdom
// Pins switching layout with live panels the new one has no place for: nothing to
// ask → switch; the preference answers for good ("tabs" / "close"); "ask" opens the
// dialog — Keep as tabs, Close them, Cancel, and "Don't ask again" stores the answer.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Terminal } from 'lucide-react'
import type {
  LayoutDefinition,
  LayoutLeftoversPreference,
  TaskLayout
} from '@slayzone/task-contracts'
import { useLayoutSwitch } from './useLayoutSwitch'

const col = (id: string, tabs: string[]) => ({
  id,
  size: { unit: 'fr' as const, value: 1 },
  slots: [
    { id, weight: 1, activeInstanceId: tabs[0], tabs: tabs.map((instanceId) => ({ instanceId })) }
  ]
})

const task: TaskLayout = {
  v: 1,
  rev: 1,
  layoutId: 'classic',
  columns: [col('terminal', ['terminal']), col('terminal:t2', ['terminal:t2'])],
  instances: {
    terminal: { id: 'terminal', kind: 'agent', settings: {} },
    'terminal:t2': { id: 'terminal:t2', kind: 'terminal', settings: { terminalGroupIds: ['g'] } }
  }
}
const focus: LayoutDefinition = {
  id: 'focus',
  name: 'Focus',
  builtin: true,
  enabled: true,
  columns: [col('terminal', ['terminal'])],
  instances: { terminal: { id: 'terminal', kind: 'agent', settings: {} } }
}

function Harness(props: {
  preference: LayoutLeftoversPreference
  live: boolean
  apply: (def: LayoutDefinition, leftovers: string) => void
  setPreference: (p: LayoutLeftoversPreference) => void
}) {
  const { requestSwitch, dialog } = useLayoutSwitch({
    layout: task,
    definitions: [focus],
    hasLiveState: () => props.live,
    preference: props.preference,
    setPreference: props.setPreference,
    describe: (inst) => ({ instanceId: inst.id, label: inst.id, icon: Terminal, holds: 'Session' }),
    apply: props.apply
  })
  return (
    <>
      <button type="button" onClick={() => requestSwitch('focus')}>
        switch
      </button>
      {dialog}
    </>
  )
}

function setup(preference: LayoutLeftoversPreference, live = true) {
  const apply = vi.fn()
  const setPreference = vi.fn()
  render(
    <Harness preference={preference} live={live} apply={apply} setPreference={setPreference} />
  )
  act(() => fireEvent.click(screen.getByText('switch')))
  return { apply, setPreference }
}

afterEach(cleanup)

describe('useLayoutSwitch', () => {
  it('switches right away when nothing live is left over', () => {
    const { apply } = setup('ask', false)
    expect(apply).toHaveBeenCalledWith(focus, 'tabs')
    expect(screen.queryByTestId('layout-switch-dialog')).toBeNull()
  })

  it('a standing preference answers without asking', () => {
    expect(setup('close').apply).toHaveBeenCalledWith(focus, 'close')
    cleanup()
    expect(setup('tabs').apply).toHaveBeenCalledWith(focus, 'tabs')
    expect(screen.queryByTestId('layout-switch-dialog')).toBeNull()
  })

  it('asks: lists the leftovers; Keep as tabs switches keeping them', async () => {
    const { apply, setPreference } = setup('ask')
    expect(apply).not.toHaveBeenCalled()
    await screen.findByTestId('layout-switch-dialog')
    expect(screen.getByTestId('layout-switch-leftover-terminal:t2').textContent).toContain(
      'Session'
    )
    fireEvent.click(screen.getByTestId('layout-switch-keep'))
    expect(apply).toHaveBeenCalledWith(focus, 'tabs')
    expect(setPreference).not.toHaveBeenCalled()
  })

  it("Close them with Don't ask again stores the answer", async () => {
    const { apply, setPreference } = setup('ask')
    await screen.findByTestId('layout-switch-dialog')
    fireEvent.click(screen.getByTestId('layout-switch-remember'))
    fireEvent.click(screen.getByTestId('layout-switch-close'))
    expect(apply).toHaveBeenCalledWith(focus, 'close')
    expect(setPreference).toHaveBeenCalledWith('close')
  })

  it('Cancel leaves the layout alone', async () => {
    const { apply } = setup('ask')
    await screen.findByTestId('layout-switch-dialog')
    fireEvent.click(screen.getByText('Cancel'))
    expect(apply).not.toHaveBeenCalled()
  })
})

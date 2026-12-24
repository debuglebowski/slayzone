// @vitest-environment jsdom
// A shown list of computers follows a computer going away and coming back, with one
// read per change however many places show it.
import { afterEach, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useQuery } from '@tanstack/react-query'
import { createTrpcTest } from '@slayzone/transport/testing'
import { ComputerListFresh } from './ComputerListFresh'
import { useTRPC } from './trpc'

afterEach(cleanup)

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })

function Shown({ id }: { id: string }) {
  const trpc = useTRPC()
  const rows = useQuery(trpc.computers.list.queryOptions()).data
  return <p data-testid={id}>{rows ? (rows[0]?.usable ? 'online' : 'offline') : 'none'}</p>
}

function setup() {
  const hub = { usable: true, reads: 0, push: (_: unknown): void => undefined }
  const { wrapper } = createTrpcTest({
    procedures: {
      'computers.list': () => {
        hub.reads++
        return [{ id: 'c1', name: 'Target', usable: hub.usable }]
      }
    },
    subscriptions: {
      'computers.onStatusChange': (_input: unknown, emit: (value: unknown) => void) => {
        hub.push = emit
        return () => undefined
      }
    }
  })
  return { hub, wrapper }
}

it('a computer that goes away and comes back: every shown list says so', async () => {
  const { hub, wrapper } = setup()
  render(
    <>
      <ComputerListFresh />
      <Shown id="menu" />
      <Shown id="field" />
    </>,
    { wrapper }
  )
  await settle()
  expect(screen.getByTestId('menu').textContent).toBe('online')

  for (const usable of [false, true]) {
    hub.usable = usable
    const before = hub.reads
    act(() => hub.push({ computerId: 'c1', connected: usable }))
    await settle()
    for (const id of ['menu', 'field'])
      expect(screen.getByTestId(id).textContent).toBe(usable ? 'online' : 'offline')
    expect(hub.reads).toBe(before + 1)
  }
})

it('nothing shows the list: a change reads nothing', async () => {
  const { hub, wrapper } = setup()
  render(<ComputerListFresh />, { wrapper })
  await settle()
  act(() => hub.push({ computerId: 'c1', connected: false }))
  await settle()
  expect(hub.reads).toBe(0)
})

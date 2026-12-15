// @vitest-environment jsdom
/**
 * A temporary task's tab IS its agent: its agent starts by itself (on any mount of
 * its page) only while that tab is open. Closed, a page of it shown anywhere else —
 * a view, Slay Mode, a page kept ready — must not bring the agent back.
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useTabStore } from '@slayzone/tabs-state'
import { useTemporaryAgentLive } from './useTemporaryAgentLive'

const tabsWith = (...taskIds: string[]) => [
  { type: 'home' as const },
  ...taskIds.map((taskId) => ({ type: 'task' as const, taskId, title: taskId }))
]

beforeEach(() => {
  useTabStore.setState({ ...useTabStore.getInitialState(), tabs: tabsWith(), activeTabIndex: 0 })
})
afterEach(cleanup)

it('a temporary task with its tab open: live', () => {
  useTabStore.setState({ tabs: tabsWith('scratch') })
  const { result } = renderHook(() => useTemporaryAgentLive({ id: 'scratch', is_temporary: true }))
  expect(result.current).toBe(true)
})

it('a temporary task whose tab is closed: not live', () => {
  useTabStore.setState({ tabs: tabsWith('other') })
  const { result } = renderHook(() => useTemporaryAgentLive({ id: 'scratch', is_temporary: true }))
  expect(result.current).toBe(false)
})

it('a regular task: never the temporary rule, tab or not', () => {
  useTabStore.setState({ tabs: tabsWith('task') })
  const { result } = renderHook(() => useTemporaryAgentLive({ id: 'task', is_temporary: false }))
  expect(result.current).toBe(false)
})

it('follows the tab: closing it turns it off', () => {
  useTabStore.setState({ tabs: tabsWith('scratch') })
  const { result } = renderHook(() => useTemporaryAgentLive({ id: 'scratch', is_temporary: true }))
  act(() => useTabStore.setState({ tabs: tabsWith() }))
  expect(result.current).toBe(false)
})

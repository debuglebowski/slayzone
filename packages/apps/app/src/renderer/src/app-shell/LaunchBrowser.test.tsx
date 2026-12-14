// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LaunchBrowser } from './LaunchBrowser'

const { call, on, useLaunchBrowserView } = vi.hoisted(() => ({
  call: vi.fn(),
  on: vi.fn(),
  useLaunchBrowserView: vi.fn()
}))

vi.mock('@slayzone/task-browser/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/task-browser/client')>()),
  getBrowserHost: () => ({ call, on }),
  useBrowserHostEvent: () => undefined,
  useLaunchBrowserView
}))

vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useClientHostEvent: () => undefined
}))

function setup(initialUrls: string[] = [], onePassword: { version: string | null } | null = null) {
  const actions = { navigate: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn() }
  useLaunchBrowserView.mockImplementation((_id: string, url: string) => ({
    viewId: 'live-view',
    state: { url },
    actions,
    placeholderRef: () => undefined
  }))
  const hostSignal = vi.fn<() => void>()
  let pendingUrls = initialUrls
  on.mockImplementation((event: string, listener: () => void) => {
    if (event === 'launch-urls-available') hostSignal.mockImplementation(listener)
    return () => undefined
  })
  call.mockImplementation(async (method: string) => {
    if (method === 'launch.onePasswordStatus') return onePassword
    if (method === 'launch.onePassword') return { version: '8.12.48.25' }
    const urls = pendingUrls
    pendingUrls = []
    return urls
  })
  render(
    <LaunchBrowser>
      <input aria-label="Workspace state" defaultValue="existing" />
    </LaunchBrowser>
  )
  return { actions, hostSignal }
}

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('launch browser', () => {
  it('accepts a search at first paint and opens it in a taskless native view', async () => {
    setup()
    const search = screen.getByRole('textbox', { name: 'Search or enter URL' })
    fireEvent.change(search, { target: { value: 'public weather' } })
    fireEvent.submit(search.closest('form')!)
    await waitFor(() =>
      expect(useLaunchBrowserView).toHaveBeenCalledWith(
        expect.any(String),
        'https://www.google.com/search?q=public%20weather',
        true
      )
    )
    expect(call).toHaveBeenCalledWith('launch.takeUrls')
    expect(screen.queryByRole('button', { name: 'Install 1Password' })).toBeNull()
  })

  it('renders cold and warm external URLs as supplied and preserves the workspace', async () => {
    const cold = 'http://example.test/first?a=%2F#test'
    const warm = 'https://example.test/second?b=%26#other'
    const { hostSignal } = setup([cold])
    const workspace = screen.getByRole('textbox', { name: 'Workspace state' })
    fireEvent.change(workspace, { target: { value: 'unsaved' } })
    await screen.findByDisplayValue(cold)
    call.mockResolvedValueOnce([warm])
    hostSignal()
    await screen.findByDisplayValue(warm)
    expect(useLaunchBrowserView).toHaveBeenCalledWith(expect.any(String), cold, true)
    expect(useLaunchBrowserView).toHaveBeenCalledWith(expect.any(String), warm, true)
    fireEvent.click(screen.getByRole('button', { name: 'Workspace' }))
    expect(screen.getByRole('textbox', { name: 'Workspace state' })).toBe(workspace)
    expect((workspace as HTMLInputElement).value).toBe('unsaved')
  })

  it('installs 1Password from the workspace toolbar and opens it for the visible browser tab', async () => {
    const url = 'https://example.test/sign-in'
    setup([], { version: null })
    fireEvent.click(await screen.findByRole('button', { name: 'Install 1Password' }))
    await screen.findByRole('button', { name: 'Open 1Password' })
    expect(call).toHaveBeenCalledWith('launch.onePassword', 'install', null, expect.any(Number))
    const address = screen.getByRole('textbox', { name: 'Search or enter URL' })
    fireEvent.change(address, { target: { value: url } })
    fireEvent.submit(address.closest('form')!)
    await screen.findByDisplayValue(url)
    fireEvent.click(screen.getByRole('button', { name: 'Open 1Password' }))
    expect(call).toHaveBeenCalledWith('launch.onePassword', 'open', 'live-view', expect.any(Number))
  })
})

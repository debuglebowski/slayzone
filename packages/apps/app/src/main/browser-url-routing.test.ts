import { describe, expect, it, vi } from 'vitest'
import { createBrowserUrlRouter } from './browser-url-routing'

function setup(isMac = true) {
  const notify = vi.fn()
  const handleAppUrl = vi.fn()
  const router = createBrowserUrlRouter({ isMac, notify, handleAppUrl })
  return { router, notify, handleAppUrl }
}

describe('browser launch URL routing', () => {
  it('retains cold URLs until the main renderer asks and drains each once', () => {
    const { router } = setup()
    const url = 'http://example.test:8080/a%2Fb?next=%2Fpath#fragment'
    router.openUrl(url)
    expect(router.takeUrls()).toEqual([url])
    expect(router.takeUrls()).toEqual([])
  })

  it('notifies for later opens and preserves the order of multiple destinations', () => {
    const { router, notify } = setup()
    expect(router.takeUrls()).toEqual([])
    router.openUrl('HTTPS://example.test/one')
    router.openArgv(['app', 'https://example.test/two', 'http://example.test/three'])
    expect(notify).toHaveBeenCalledTimes(2)
    expect(router.takeUrls()).toEqual([
      'HTTPS://example.test/one',
      'https://example.test/two',
      'http://example.test/three'
    ])
  })

  it('retains the first slayzone argv callback and forwards macOS app URLs', () => {
    const { router, handleAppUrl } = setup()
    const callback = 'slayzone:///auth/callback?code=example'
    const task = 'slayzone://task/task-id'
    router.openArgv(['app', callback, task, 'https://example.test'])
    router.openUrl(task)
    expect(handleAppUrl.mock.calls).toEqual([[callback], [task]])
    expect(router.takeUrls()).toEqual(['https://example.test'])
  })

  it('rejects malformed, relative and non-HTTP destinations for the browser', () => {
    const { router, notify } = setup()
    router.openArgv([
      'app',
      '--url=https://example.test',
      '//example.test',
      'https://',
      'https:///example.test',
      'file:///tmp/site.html',
      'javascript:example',
      'https://example.test/embedded\nnewline'
    ])
    expect(router.takeUrls()).toEqual([])
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps argv callbacks on other platforms and leaves their HTTP routing alone', () => {
    const { router, handleAppUrl, notify } = setup(false)
    const callback = 'slayzone://auth/callback#code=example'
    router.openArgv(['app', callback, 'https://example.test'])
    expect(handleAppUrl).toHaveBeenCalledWith(callback)
    expect(router.takeUrls()).toEqual([])
    expect(notify).not.toHaveBeenCalled()
  })
})

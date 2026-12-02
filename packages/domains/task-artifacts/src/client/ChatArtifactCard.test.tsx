// @vitest-environment jsdom
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TaskArtifact } from '@slayzone/task-contracts'

/** The task's artifacts (`artifacts.getByTask`) and each file's bytes. */
const hub: {
  artifacts: TaskArtifact[]
  files: Record<string, { text: string; size?: number }>
} = { artifacts: [], files: {} }

vi.mock('./trpc', () => {
  const trpc = {
    artifacts: {
      getByTask: {
        queryOptions: ({ taskId }: { taskId: string }) => ({
          queryKey: ['getByTask', taskId],
          queryFn: async () => hub.artifacts
        })
      },
      onContentChanged: { subscriptionOptions: (_input: unknown, opts: unknown) => opts }
    }
  }
  const client = {
    artifacts: {
      readBytesChunk: {
        query: async ({ id, length }: { id: string; length: number }) => {
          const file = hub.files[id]
          if (!file) return null
          const bytes = new TextEncoder().encode(file.text).slice(0, length)
          return {
            data: Buffer.from(bytes).toString('base64'),
            size: file.size ?? bytes.byteLength,
            version: 1
          }
        }
      },
      getFilePath: { query: async ({ id }: { id: string }) => `/hub/artifacts/${id}` }
    }
  }
  return { useTRPC: () => trpc, useTRPCClient: () => client }
})
vi.mock('@slayzone/transport/client', () => ({
  useSubscription: () => undefined,
  useHubId: () => null
}))
vi.mock('@slayzone/editor', () => ({ useHtmlPreviewLinks: () => undefined }))
vi.mock('@slayzone/markdown/client', () => ({
  Markdown: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div>,
  MermaidBlock: ({ code }: { code: string }) => <div data-testid="mermaid">{code}</div>
}))

const {
  ChatArtifactCard,
  CHAT_ARTIFACT_MAX_HEIGHT,
  HTML_MEASURING,
  nextHtmlLayout,
  resolveArtifactRef,
  settleHtmlLayout
} = await import('./ChatArtifactCard')
const { HTML_PREVIEW_SIZE_MESSAGE_TYPE } = await import('@slayzone/platform/html-preview-size')

const ID = '3f9a12c4-7d1e-4b2a-9c55-0e8f1a2b3c4d'

function artifact(over: Partial<TaskArtifact> = {}): TaskArtifact {
  return {
    id: ID,
    task_id: 'task-1',
    folder_id: null,
    title: 'report.md',
    render_mode: null,
    view_mode: null,
    readability_override: null,
    width_override: null,
    zoom_pct: null,
    html_theme_override: null,
    language: null,
    order: 0,
    created_at: '2026-12-02T00:00:00Z',
    updated_at: '2026-12-02T00:00:00Z',
    current_version_id: null,
    ...over
  }
}

/** jsdom lays nothing out: every element reports this content height. */
let contentHeight = 100
let resizeCallbacks: Array<() => void> = []

beforeEach(() => {
  hub.artifacts = [artifact()]
  hub.files = { [ID]: { text: '# Report\n\nAll good.' } }
  contentHeight = 100
  resizeCallbacks = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb)
      }
      observe() {}
      disconnect() {}
    }
  )
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => contentHeight
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderCard(props: Partial<React.ComponentProps<typeof ChatArtifactCard>> = {}) {
  const onOpen = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ChatArtifactCard
        taskId="task-1"
        artifactRef="3f9a12c4"
        title="report.md"
        onOpen={onOpen}
        {...props}
      />
    </QueryClientProvider>
  )
  return { onOpen }
}

describe('resolveArtifactRef', () => {
  it('takes the exact id, else the one id the prefix names', () => {
    const other = artifact({ id: '3f9b0000-0000-0000-0000-000000000000' })
    expect(resolveArtifactRef([artifact(), other], ID)?.id).toBe(ID)
    expect(resolveArtifactRef([artifact(), other], '3f9a')?.id).toBe(ID)
    expect(resolveArtifactRef([artifact(), other], '3f9')).toBeNull()
    expect(resolveArtifactRef([artifact()], 'ffff')).toBeNull()
  })
})

describe('ChatArtifactCard', () => {
  it('shows a markdown artifact whole when it fits; the header opens it', async () => {
    const { onOpen } = renderCard()
    expect((await screen.findByTestId('markdown')).textContent).toContain('All good.')
    const body = screen.getByTestId('chat-artifact-body')
    expect(body.dataset.preview).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: /report\.md/ }))
    expect(onOpen).toHaveBeenCalledWith(ID)
  })

  it('becomes a preview when taller than the chat: a click on it opens it', async () => {
    contentHeight = CHAT_ARTIFACT_MAX_HEIGHT + 200
    const { onOpen } = renderCard()
    await screen.findByTestId('markdown')
    const body = screen.getByTestId('chat-artifact-body')
    await waitFor(() => expect(body.dataset.preview).toBe('true'))
    fireEvent.click(screen.getByRole('button', { name: /to see all/ }))
    expect(onOpen).toHaveBeenCalledWith(ID)
  })

  it('re-measures when its content grows after mount', async () => {
    renderCard()
    await screen.findByTestId('markdown')
    const body = screen.getByTestId('chat-artifact-body')
    expect(body.dataset.preview).toBeUndefined()
    contentHeight = CHAT_ARTIFACT_MAX_HEIGHT + 1
    for (const cb of resizeCallbacks) cb()
    await waitFor(() => expect(body.dataset.preview).toBe('true'))
  })

  it('shows code fenced, in its language', async () => {
    hub.artifacts = [artifact({ title: 'main.ts' })]
    hub.files = { [ID]: { text: 'const x = 1' } }
    renderCard()
    expect((await screen.findByTestId('markdown')).textContent).toBe('```ts\nconst x = 1\n```')
  })

  it('is always a preview of a file longer than it read', async () => {
    hub.files = { [ID]: { text: '# Big', size: 10_000_000 } }
    renderCard()
    await screen.findByTestId('markdown')
    await waitFor(() =>
      expect(screen.getByTestId('chat-artifact-body').dataset.preview).toBe('true')
    )
  })

  describe('an HTML artifact', () => {
    beforeEach(() => {
      hub.artifacts = [artifact({ title: 'site.html' })]
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get: () => 600
      })
    })
    afterEach(() => {
      vi.useRealTimers()
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
    })

    /** The page in the card's frame reports its size, as the injected reporter does. */
    const report = (iframe: HTMLIFrameElement, size: { height: number; width?: number }) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: iframe.contentWindow,
            data: {
              type: HTML_PREVIEW_SIZE_MESSAGE_TYPE,
              width: size.width ?? 600,
              height: size.height,
              viewportWidth: 600,
              complete: true
            }
          })
        )
      })
    const frame = async () => {
      const body = await screen.findByTestId('chat-artifact-html')
      return { body, iframe: (await screen.findByTitle('site.html')) as HTMLIFrameElement }
    }

    it('that fits the chat shows at its real size, usable in place', async () => {
      const { onOpen } = renderCard()
      const { body, iframe } = await frame()
      report(iframe, { height: 140 })
      expect(body.dataset.fit).toBe('inline')
      expect(body.style.height).toBe('140px')
      expect(iframe.style.height).toBe('140px')
      expect(iframe.className).not.toContain('pointer-events-none')
      expect(screen.queryByRole('button', { name: 'Open site.html' })).toBeNull()
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('taller than the chat is a thumbnail whose click opens it', async () => {
      const { onOpen } = renderCard()
      const { body, iframe } = await frame()
      report(iframe, { height: CHAT_ARTIFACT_MAX_HEIGHT + 1 })
      expect(body.dataset.fit).toBe('thumbnail')
      expect(iframe.style.width).toBe('1280px')
      fireEvent.click(screen.getByRole('button', { name: 'Open site.html' }))
      expect(onOpen).toHaveBeenCalledWith(ID)
    })

    it('wider than the chat is a thumbnail', async () => {
      renderCard()
      const { body, iframe } = await frame()
      report(iframe, { height: 100, width: 900 })
      expect(body.dataset.fit).toBe('thumbnail')
    })

    it('ignores sizes posted by any other frame', async () => {
      renderCard()
      const { body } = await frame()
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: window,
            data: {
              type: HTML_PREVIEW_SIZE_MESSAGE_TYPE,
              width: 600,
              height: 100,
              viewportWidth: 600,
              complete: true
            }
          })
        )
      })
      expect(body.dataset.fit).toBeUndefined()
    })

    it('whose page never reports a size becomes a thumbnail once loaded', async () => {
      renderCard()
      const { body, iframe } = await frame()
      vi.useFakeTimers()
      fireEvent.load(iframe)
      act(() => vi.advanceTimersByTime(3000))
      expect(body.dataset.fit).toBe('thumbnail')
    })
  })

  it('shows the header alone for a binary file', async () => {
    hub.files = { [ID]: { text: 'PK\u0000\u0003zip' } }
    renderCard()
    await screen.findByRole('button', { name: /report\.md/ })
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(screen.queryByTestId('chat-artifact-body')).toBeNull()
  })

  it('shows nothing for a reference to no artifact of the task', async () => {
    renderCard({ artifactRef: 'ffffffff' })
    await waitFor(() => expect(screen.queryByTestId('chat-artifact-card')).toBeNull())
  })
})

describe('HTML layout', () => {
  const size = (height: number, extra: { width?: number; complete?: boolean } = {}) => ({
    type: HTML_PREVIEW_SIZE_MESSAGE_TYPE as typeof HTML_PREVIEW_SIZE_MESSAGE_TYPE,
    width: extra.width ?? 600,
    height,
    viewportWidth: 600,
    complete: extra.complete ?? true
  })

  it('decides only once the page has loaded', () => {
    const early = nextHtmlLayout(HTML_MEASURING, size(100, { complete: false }))
    expect(early).toEqual({ fit: null, height: 100, fits: true })
    expect(nextHtmlLayout(early, size(500))).toMatchObject({ fit: 'thumbnail' })
    expect(nextHtmlLayout(early, size(200))).toEqual({ fit: 'inline', height: 200, fits: true })
  })

  it('keeps an inline page inline as it grows, up to the chat height', () => {
    const inline = nextHtmlLayout(HTML_MEASURING, size(100))
    expect(nextHtmlLayout(inline, size(2000))).toMatchObject({
      fit: 'inline',
      height: CHAT_ARTIFACT_MAX_HEIGHT
    })
  })

  it('never leaves the thumbnail', () => {
    const thumb = nextHtmlLayout(HTML_MEASURING, size(2000))
    expect(nextHtmlLayout(thumb, size(10))).toBe(thumb)
  })

  it('settles on the last size, a thumbnail without one', () => {
    expect(settleHtmlLayout(HTML_MEASURING).fit).toBe('thumbnail')
    const early = nextHtmlLayout(HTML_MEASURING, size(100, { complete: false }))
    expect(settleHtmlLayout(early).fit).toBe('inline')
  })
})

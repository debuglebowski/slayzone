import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Toaster, toast } from './index'
import { onToastShown, summarizeToastText, TOAST_SUMMARY_MAX, type ShownToast } from './toast'

const HTTP_ERROR = [
  'Update failed: Cannot find zone-latest-mac.yml in the latest release artifacts (https://github.com/x/y/releases/download/v1/zone-latest-mac.yml): HttpError: 404',
  '"method: GET url: https://github.com/x/y/releases/download/v1/zone-latest-mac.yml',
  '',
  'Please double check that your authentication token is correct.',
  'Headers: {',
  '  "server": "github.com",',
  '  "content-type": "text/plain; charset=utf-8"',
  '}'
].join('\n')

const ZOD_ERROR = `Could not save: ${JSON.stringify(
  [
    { code: 'invalid_type', expected: 'string', path: ['title'], message: 'Title is required' },
    { code: 'too_big', path: ['notes'], message: 'Too long' }
  ],
  null,
  2
)}`

describe('summarizeToastText', () => {
  it('leaves short text alone', () => {
    expect(summarizeToastText('Could not save: network down')).toEqual({
      summary: 'Could not save: network down',
      details: null
    })
  })

  it('cuts a long multi-line error to a short first line, the rest as details', () => {
    const { summary, details } = summarizeToastText(HTTP_ERROR)
    expect(summary.length).toBeLessThanOrEqual(TOAST_SUMMARY_MAX)
    expect(summary.startsWith('Update failed: Cannot find zone-latest-mac.yml')).toBe(true)
    expect(summary).not.toContain('\n')
    expect(details).toBe(HTTP_ERROR)
  })

  it('names the first validation issue of a JSON issue list', () => {
    const { summary, details } = summarizeToastText(ZOD_ERROR)
    expect(summary).toBe('Could not save: Title is required (+1 more)')
    expect(details).toBe(ZOD_ERROR)
  })

  it('cuts one very long line at a word boundary', () => {
    const long = `Failed: ${'word '.repeat(80)}`.trim()
    const { summary, details } = summarizeToastText(long)
    expect(summary.length).toBeLessThanOrEqual(TOAST_SUMMARY_MAX)
    expect(summary.endsWith('…')).toBe(true)
    expect(details).toBe(long)
  })
})

describe('toast (the @slayzone/ui export)', () => {
  afterEach(() => {
    act(() => toast.dismiss())
    cleanup()
  })

  it('shows a long error as a short line, its full text behind Details', async () => {
    render(<Toaster />)
    act(() => {
      toast.error(HTTP_ERROR)
    })
    const summary = await screen.findByText(/^Update failed: Cannot find zone-latest-mac\.yml/)
    expect(summary.textContent!.length).toBeLessThanOrEqual(TOAST_SUMMARY_MAX)
    expect(screen.queryByText(/Please double check/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    // The full text opens in a dialog, never inside the toast: sonner fixes each
    // toast's height when it mounts, so text growing inside one spills over the others.
    const dialog = await screen.findByRole('dialog')
    expect(dialog.closest('[data-sonner-toast]')).toBeNull()
    expect(within(dialog).getByText(/Please double check/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeTruthy()
  })

  // One toast by a fixed id, its text replaced (Slay Mode's; sonner patch).
  it('shows a message sent while the toast it replaces is leaving', async () => {
    render(<Toaster />)
    act(() => {
      toast('First', { id: 'slot', duration: 50 })
    })
    await screen.findByText('First')
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast][data-removed="true"]')).not.toBeNull()
    )
    act(() => {
      toast('Second', { id: 'slot', duration: 5_000 })
    })
    await screen.findByText('Second')
    // Past the leaving one's unmount (200 ms).
    await act(() => new Promise((r) => setTimeout(r, 400)))
    expect(screen.getByText('Second').closest('[data-sonner-toast]')).toHaveProperty(
      'dataset.removed',
      'false'
    )
  })

  it('gives a replaced toast its whole time, also with the same duration', async () => {
    render(<Toaster />)
    act(() => {
      toast('First', { id: 'slot', duration: 1_000 })
    })
    const first = await screen.findByText('First')
    await act(() => new Promise((r) => setTimeout(r, 700)))
    // The pointer on it holds its timer (a press on its button).
    fireEvent.mouseMove(first.closest('ol')!)
    act(() => {
      toast('Second', { id: 'slot', duration: 1_000 })
    })
    await screen.findByText('Second')
    fireEvent.mouseLeave(first.closest('ol')!)
    await act(() => new Promise((r) => setTimeout(r, 600)))
    expect(screen.getByText('Second').closest('[data-sonner-toast]')).toHaveProperty(
      'dataset.removed',
      'false'
    )
  })

  it('keeps the Details dialog open when the toast goes away', async () => {
    render(<Toaster />)
    act(() => {
      toast.error(HTTP_ERROR)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Details' }))
    await screen.findByRole('dialog')
    act(() => toast.dismiss())
    await waitFor(() => expect(document.querySelector('[data-sonner-toast]')).toBeNull())
    expect(within(screen.getByRole('dialog')).getByText(/Please double check/)).toBeTruthy()
  })

  it('collapses a long description and keeps a short title as is', async () => {
    render(<Toaster />)
    act(() => {
      toast.error('Background server failed', { description: HTTP_ERROR })
    })
    expect(await screen.findByText('Background server failed')).toBeTruthy()
    expect(screen.queryByText(/Please double check/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(within(await screen.findByRole('dialog')).getByText(/Please double check/)).toBeTruthy()
  })

  it('renders a short toast unchanged, with no Details', async () => {
    render(<Toaster />)
    act(() => {
      toast.error('Could not copy to clipboard')
    })
    expect(await screen.findByText('Could not copy to clipboard')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
  })

  it('keeps the rest of the sonner API', () => {
    for (const fn of [
      'success',
      'info',
      'warning',
      'loading',
      'message',
      'promise',
      'custom',
      'dismiss'
    ] as const) {
      expect(typeof toast[fn]).toBe('function')
    }
  })
})

describe('onToastShown', () => {
  afterEach(() => {
    act(() => toast.dismiss())
    cleanup()
  })

  it('reports each toast with its full text, before any collapsing', () => {
    const seen: ShownToast[] = []
    const stop = onToastShown((t) => seen.push(t))
    toast.error(HTTP_ERROR)
    toast.warning('Low disk', { description: ZOD_ERROR })
    toast('Plain')
    toast.success('Saved')
    stop()
    toast.error('after unsubscribe')
    expect(seen.map(({ type, title, description }) => ({ type, title, description }))).toEqual([
      { type: 'error', title: HTTP_ERROR, description: null },
      { type: 'warning', title: 'Low disk', description: ZOD_ERROR },
      { type: 'default', title: 'Plain', description: null },
      { type: 'success', title: 'Saved', description: null }
    ])
    expect(seen.every((t) => t.id !== undefined)).toBe(true)
  })

  it('reports a non-text title as null', () => {
    const seen: ShownToast[] = []
    const stop = onToastShown((t) => seen.push(t))
    toast.info(<b>Bold</b>)
    stop()
    expect(seen[0]).toMatchObject({ type: 'info', title: null })
  })

  it('still shows the toast when a listener throws', async () => {
    const stop = onToastShown(() => {
      throw new Error('listener broke')
    })
    render(<Toaster />)
    act(() => {
      toast.error('Shown anyway')
    })
    expect(await screen.findByText('Shown anyway')).toBeTruthy()
    stop()
  })
})

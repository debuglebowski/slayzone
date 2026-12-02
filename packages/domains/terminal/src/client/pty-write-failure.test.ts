/**
 * Which failed terminal writes reach the person typing as a toast (issue #190):
 * the terminal's own focus / mouse reports never do, and neither does a failure
 * something else already shows (hub connection banner, computer-offline overlay).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toastError = vi.fn()
vi.mock('@slayzone/ui', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a) },
}))

const { notifyOnPtyWriteFailure } = await import('./direct-pty')

const settle = () => new Promise((r) => setTimeout(r, 0))
const answered = (code: string) =>
  Object.assign(new Error(code), { data: { code } })

beforeEach(() => {
  toastError.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('notifyOnPtyWriteFailure', () => {
  it('stays quiet for a focus report the session refused', async () => {
    notifyOnPtyWriteFailure('s1', '\x1b[I', Promise.resolve(false))
    notifyOnPtyWriteFailure(
      's1',
      '\x1b[O',
      Promise.reject(answered('INTERNAL_SERVER_ERROR')),
    )
    await settle()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('stays quiet for mouse reports', async () => {
    notifyOnPtyWriteFailure(
      's1',
      '\x1b[<35;10;4M\x1b[<35;11;4M',
      Promise.resolve(false),
    )
    await settle()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('stays quiet when the hub connection is down (the banner says so)', async () => {
    notifyOnPtyWriteFailure(
      's1',
      'a',
      Promise.reject(new Error('WebSocket closed')),
    )
    await settle()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('stays quiet when the computer is offline (the terminal says so)', async () => {
    notifyOnPtyWriteFailure(
      's1',
      'a',
      Promise.reject(answered('SERVICE_UNAVAILABLE')),
    )
    await settle()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('tells the person a typed key reached no running session', async () => {
    notifyOnPtyWriteFailure('s1', 'a\x1b[O', Promise.resolve(false))
    await settle()
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError.mock.calls[0][0]).toMatch(/isn.t running/)
  })

  it('reports any other refusal of typed input', async () => {
    notifyOnPtyWriteFailure(
      's1',
      'a',
      Promise.reject(answered('INTERNAL_SERVER_ERROR')),
    )
    await settle()
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when the write landed', async () => {
    notifyOnPtyWriteFailure('s1', 'a', Promise.resolve(true))
    await settle()
    expect(toastError).not.toHaveBeenCalled()
  })
})

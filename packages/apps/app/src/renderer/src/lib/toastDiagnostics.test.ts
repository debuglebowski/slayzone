import { describe, expect, it } from 'vitest'
import { summarizeToastText } from '@slayzone/ui'
import { toastDiagnosticEvent } from './toastDiagnostics'

describe('toastDiagnosticEvent', () => {
  it('records an error toast at error level: short message, full text in the payload', () => {
    const long = `Update failed: ${'x'.repeat(5000)}`
    expect(
      toastDiagnosticEvent({ id: 7, type: 'error', title: long, description: 'more' })
    ).toEqual({
      event: 'renderer.toast',
      level: 'error',
      message: summarizeToastText(long).summary,
      payload: {
        toastId: 7,
        type: 'error',
        title: long,
        description: 'more',
        titleLength: long.length,
        descriptionLength: 4,
        stack: expect.stringContaining('toastDiagnostics.test.ts')
      }
    })
  })

  it('maps warning to warn and every other type to info', () => {
    expect(
      toastDiagnosticEvent({ id: 1, type: 'warning', title: 'w', description: null }).level
    ).toBe('warn')
    for (const type of ['default', 'success', 'info', 'message', 'loading'] as const) {
      expect(toastDiagnosticEvent({ id: 1, type, title: 't', description: null }).level).toBe(
        'info'
      )
    }
  })

  it('falls back to the description, then the type, for the message', () => {
    expect(
      toastDiagnosticEvent({ id: 1, type: 'error', title: null, description: 'only text' }).message
    ).toBe('only text')
    expect(
      toastDiagnosticEvent({ id: 1, type: 'error', title: null, description: null }).message
    ).toBe('error toast')
  })
})

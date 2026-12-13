import {
  recordClientError as sendClientError,
  recordClientEvent
} from '@slayzone/diagnostics/client'
import { getTrpcClient } from '../trpc'
import type { ClientErrorEventInput } from '@slayzone/types'
import type { ShownToast } from '@slayzone/ui'
import { toastDiagnosticEvent } from './toastDiagnostics'

type DiagnosticsContext = Record<string, unknown>

let diagnosticsContext: DiagnosticsContext = {}

export function updateDiagnosticsContext(next: DiagnosticsContext): void {
  diagnosticsContext = { ...diagnosticsContext, ...next }
}

export function getDiagnosticsContext(): DiagnosticsContext {
  return { ...diagnosticsContext }
}

export function recordDiagnosticsTimeline(event: string, payload?: Record<string, unknown>): void {
  try {
    recordClientEvent(getTrpcClient(), {
      event: `renderer.timeline.${event}`,
      level: 'info',
      message: event,
      payload: {
        ...payload,
        context: getDiagnosticsContext()
      }
    })
  } catch {
    // ignore diagnostics failures (incl. tRPC client not yet ready)
  }
}

/** One renderer diagnostics event under its own name (not the timeline prefix). */
export function recordRendererEvent(
  event: string,
  message: string,
  payload: Record<string, unknown>
): void {
  try {
    recordClientEvent(getTrpcClient(), {
      event,
      level: 'info',
      message,
      payload
    })
  } catch {
    // ignore diagnostics failures (incl. tRPC client not yet ready)
  }
}

export function recordClientError(input: ClientErrorEventInput): void {
  try {
    sendClientError(getTrpcClient(), input)
  } catch {
    // ignore diagnostics failures before tRPC boot / during crash paths
  }
}

/** One `renderer.toast` event: a toast the user saw, with its full text. */
export function recordToastShown(shown: ShownToast): void {
  try {
    recordClientEvent(getTrpcClient(), toastDiagnosticEvent(shown))
  } catch {
    // ignore diagnostics failures (incl. tRPC client not yet ready)
  }
}

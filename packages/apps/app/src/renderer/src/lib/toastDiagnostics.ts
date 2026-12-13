import type { ClientDiagnosticEventInput } from '@slayzone/diagnostics/shared'
import { summarizeToastText, type ShownToast, type ToastType } from '@slayzone/ui'

const LEVEL: Record<ToastType, NonNullable<ClientDiagnosticEventInput['level']>> = {
  error: 'error',
  warning: 'warn',
  default: 'info',
  success: 'info',
  info: 'info',
  message: 'info',
  loading: 'info'
}

/**
 * One `renderer.toast` diagnostics event per toast shown: what the user saw, when.
 * The message is the toast's short summary; the payload keeps its full text (a
 * long error is collapsed on screen, never in the record).
 */
export function toastDiagnosticEvent(shown: ShownToast): ClientDiagnosticEventInput {
  const text = shown.title ?? shown.description
  return {
    event: 'renderer.toast',
    level: LEVEL[shown.type],
    message: text ? summarizeToastText(text).summary : `${shown.type} toast`,
    payload: {
      toastId: shown.id,
      type: shown.type,
      title: shown.title,
      description: shown.description
    }
  }
}

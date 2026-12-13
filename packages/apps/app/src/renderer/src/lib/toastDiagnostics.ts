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
 *
 * The hub keeps no renderer text (diagnostics chat-privacy: a renderer event's
 * message and free-text fields are dropped, since a window can show chat content).
 * What it keeps: the type, the text lengths, and the call site's stack frames
 * (file:line:col), which name the code that showed the toast. The text is sent as
 * well, so the record holds it wherever that rule allows it.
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
      description: shown.description,
      titleLength: shown.title?.length ?? 0,
      descriptionLength: shown.description?.length ?? 0,
      // Captured here, inside the toast call: the frames below the toast module's
      // own are the code that showed it.
      stack: new Error('toast').stack ?? null
    }
  }
}

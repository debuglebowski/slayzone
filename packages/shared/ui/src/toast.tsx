import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { ChevronRight, Copy } from 'lucide-react'
import {
  Toaster as SonnerToaster,
  toast as sonnerToast,
  type ExternalToast,
  type ToasterProps
} from 'sonner'
import { Button } from './button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './dialog'

/**
 * Toasts made through `@slayzone/ui` never show a wall of text.
 *
 * Many call sites toast a raw `err.message`, and some errors are huge: an
 * electron-updater HttpError carries the request and every response header, a tRPC
 * validation error is a pretty-printed JSON issue list. Shown as is, one fills the
 * screen. So a long title or description is cut to one short line here, and the full
 * text opens from a Details button in a dialog with a Copy button: nothing is lost, and no call
 * site has to remember to do it.
 */

/** Longest summary line, in characters (ellipsis included). */
export const TOAST_SUMMARY_MAX = 140
/** A text longer than this, or with more lines than {@link TOAST_MAX_LINES}, collapses. */
const TOAST_TEXT_MAX = 180
const TOAST_MAX_LINES = 2

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  const room = text.slice(0, max - 1)
  const space = room.lastIndexOf(' ')
  return `${(space > max * 0.6 ? room.slice(0, space) : room).trimEnd()}…`
}

/** `prefix: [{ message }, …]` (a tRPC/zod validation error) → `prefix: first message (+N more)`. */
function summarizeIssueList(text: string): string | null {
  const start = text.search(/[[{]/)
  if (start === -1) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start))
  } catch {
    return null
  }
  const issues = Array.isArray(parsed) ? parsed : [parsed]
  const messages = issues
    .map((i) => (i && typeof i === 'object' ? (i as { message?: unknown }).message : null))
    .filter((m): m is string => typeof m === 'string' && m.trim() !== '')
  if (messages.length === 0) return null
  const prefix = text.slice(0, start).trim()
  const more = messages.length > 1 ? ` (+${messages.length - 1} more)` : ''
  return `${prefix ? `${prefix} ` : ''}${messages[0].trim()}${more}`
}

/** A toast text's short summary, and its full text when the summary leaves part of it out. */
export function summarizeToastText(text: string): { summary: string; details: string | null } {
  const trimmed = text.trim()
  const lines = trimmed.split('\n')
  if (trimmed.length <= TOAST_TEXT_MAX && lines.length <= TOAST_MAX_LINES) {
    return { summary: text, details: null }
  }
  const firstLine = lines.find((l) => l.trim() !== '')?.trim() ?? ''
  const summary = summarizeIssueList(trimmed) ?? firstLine
  return { summary: cutAtWord(summary, TOAST_SUMMARY_MAX), details: text }
}

interface OpenDetails {
  title: string
  details: string
}

// Which toast's full text the Details dialog shows. It lives here, not in the toast:
// sonner fixes each toast's height when it mounts (text growing inside one spills over
// the toasts below), and a toast unmounts when it times out, which would close a dialog
// rendered from inside it.
let openDetails: OpenDetails | null = null
const listeners = new Set<() => void>()
function setOpenDetails(next: OpenDetails | null): void {
  openDetails = next
  for (const l of listeners) l()
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The collapsed full text: a summary line, then a Details button opening the full text. */
export function ToastDetails({
  lead,
  title,
  details
}: {
  lead?: ReactNode
  title?: string
  details: string
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {lead}
      <button
        type="button"
        className="inline-flex w-fit items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpenDetails({ title: title ?? 'Details', details })}
      >
        <ChevronRight className="size-3" />
        Details
      </button>
    </div>
  )
}

/** The full text of the toast whose Details was clicked, with a Copy button. */
function ToastDetailsDialog(): ReactNode {
  const current = useSyncExternalStore(subscribe, () => openDetails)
  // Text opened under a Toaster that is gone must not reappear under the next one.
  useEffect(() => () => setOpenDetails(null), [])
  return (
    <Dialog open={current !== null} onOpenChange={(open) => !open && setOpenDetails(null)}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle className="pr-6 break-words">{current?.title}</DialogTitle>
          <DialogDescription className="sr-only">Full text of the notification</DialogDescription>
        </DialogHeader>
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-muted p-3 font-mono text-xs text-muted-foreground select-text">
          {current?.details}
        </pre>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void navigator.clipboard?.writeText(current?.details ?? '').catch(() => {
                // No clipboard access: the text stays selectable above.
              })
            }
          >
            <Copy />
            Copy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** sonner's `Toaster`, plus the dialog that shows a collapsed toast's full text. */
export function Toaster(props: ToasterProps): ReactNode {
  return (
    <>
      <SonnerToaster {...props} />
      <ToastDetailsDialog />
    </>
  )
}

type Title = Parameters<typeof sonnerToast>[0]

/** A toast's title and options with any long string text collapsed behind Details. */
function collapse(message: Title, data?: ExternalToast): [Title, ExternalToast | undefined] {
  let title = message
  let titleDetails: string | null = null
  if (typeof message === 'string') {
    const s = summarizeToastText(message)
    title = s.summary
    titleDetails = s.details
  }
  const description = data?.description
  let lead: ReactNode = typeof description === 'function' ? description() : description
  let details = titleDetails
  if (typeof description === 'string') {
    const s = summarizeToastText(description)
    lead = s.summary
    // The title's full text, when it was cut too, comes first.
    if (s.details) details = titleDetails ? `${titleDetails}\n\n${s.details}` : s.details
  }
  if (!details) return [title, data]
  const dialogTitle = typeof title === 'string' ? title : undefined
  return [
    title,
    { ...data, description: <ToastDetails lead={lead} title={dialogTitle} details={details} /> }
  ]
}

type Show = (message: Title, data?: ExternalToast) => string | number
const wrap =
  (show: Show): Show =>
  (message, data) =>
    show(...collapse(message, data))

/** sonner's `toast`, with long text collapsed (see the file comment). Same API. */
export const toast: typeof sonnerToast = Object.assign(wrap(sonnerToast), {
  ...sonnerToast,
  success: wrap(sonnerToast.success),
  info: wrap(sonnerToast.info),
  warning: wrap(sonnerToast.warning),
  error: wrap(sonnerToast.error),
  message: wrap(sonnerToast.message),
  loading: wrap(sonnerToast.loading)
})

import { useState, type ReactNode } from 'react'
import { ChevronRight, Copy } from 'lucide-react'
import { toast as sonnerToast, type ExternalToast } from 'sonner'

/**
 * Toasts made through `@slayzone/ui` never show a wall of text.
 *
 * Many call sites toast a raw `err.message`, and some errors are huge: an
 * electron-updater HttpError carries the request and every response header, a tRPC
 * validation error is a pretty-printed JSON issue list. Shown as is, one fills the
 * screen. So a long title or description is cut to one short line here, and the full
 * text sits behind a Details toggle with a Copy button: nothing is lost, and no call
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

/** The collapsed full text: a Details toggle, and once open, the text and a Copy button. */
export function ToastDetails({ lead, details }: { lead?: ReactNode; details: string }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {lead}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronRight className={`size-3 transition-transform ${open ? 'rotate-90' : ''}`} />
          Details
        </button>
        {open ? (
          <button
            type="button"
            className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() =>
              void navigator.clipboard?.writeText(details).catch(() => {
                // No clipboard access: the text stays selectable above.
              })
            }
          >
            <Copy className="size-3" />
            Copy
          </button>
        ) : null}
      </div>
      {open ? (
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-muted p-2 font-mono text-[11px] text-muted-foreground select-text">
          {details}
        </pre>
      ) : null}
    </div>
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
  return [title, { ...data, description: <ToastDetails lead={lead} details={details} /> }]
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

/**
 * Artifacts an agent created in a chat turn, read from the shell calls that ran
 * `slay … artifacts create|upload` (the CLI is how agents make artifacts). The
 * chat shows each one inline under its turn (`ActivityTurn.artifacts`).
 *
 * The CLI's own output names the artifact: `Created: <id8>  <title>` /
 * `Uploaded: <id8>  <title>`, or the whole row with `--json`. The short id is
 * resolved against the task's artifacts where the card renders; one that names
 * nothing there (another task's, a view's, deleted) shows nothing.
 *
 * A compacted history row has no output: the computer reads it before compacting
 * and keeps the list in `toolPreview.artifacts` (`previewToolRow`).
 */
import type { ToolInvocation } from './chat-timeline'
import { SHELL_TOOL_NAMES } from './turn-file-changes'

/** One artifact a call created. */
export interface ArtifactCreatedRef {
  /** The artifact id, or the CLI's 8-character prefix of it. */
  ref: string
  title: string
}

/** A command that creates artifacts: `artifacts create` / `artifacts upload` (tasks' or views'). */
const CREATE_COMMAND = /\bartifacts\s+(?:create|upload)\b/
/** The CLI's line for each one (`console.log` in cli tasks/artifacts.ts). */
const CREATED_LINE = /^(?:Created|Uploaded): ([0-9a-f]{8}) {2}(.+?)\s*$/gm

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** The command text: Bash's string, Codex's string or argv (shell wrapper and all). */
function commandOf(invocation: ToolInvocation): string {
  const input = isRecord(invocation.input) ? invocation.input : {}
  const structured = isRecord(invocation.result?.structured) ? invocation.result.structured : {}
  const raw = input.command ?? structured.command
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw.filter((part) => typeof part === 'string').join(' ')
  return ''
}

function rawText(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw || undefined
  if (!Array.isArray(raw)) return undefined
  const text = raw
    .map((block) => (typeof block === 'string' ? block : isRecord(block) ? str(block.text) : ''))
    .filter(Boolean)
    .join('\n')
  return text || undefined
}

/** Every place a finished shell call's output can be: the result, Codex's item, a background task's end. */
function outputsOf(invocation: ToolInvocation): string[] {
  const structured = isRecord(invocation.result?.structured) ? invocation.result.structured : {}
  return [
    rawText(invocation.result?.rawContent),
    str(structured.aggregatedOutput),
    str(structured.output),
    str(structured.stdout),
    str(invocation.task?.finalOutput?.output)
  ].filter((text): text is string => text !== undefined)
}

/** `--json`: the CLI prints the artifact row alone. */
function jsonRef(output: string): ArtifactCreatedRef | null {
  const text = output.trim()
  if (!text.startsWith('{') || !text.endsWith('}')) return null
  try {
    const row: unknown = JSON.parse(text)
    if (!isRecord(row)) return null
    const ref = str(row.id)
    const title = str(row.title)
    return ref && title ? { ref, title } : null
  } catch {
    return null
  }
}

/**
 * The artifacts one shell call created, in the order it printed them, each once.
 * None for other tools, a call still running, a denied call, or a command that
 * doesn't create artifacts. A failed call keeps what it created before failing.
 */
export function artifactRefsOf(invocation: ToolInvocation): ArtifactCreatedRef[] {
  if (!SHELL_TOOL_NAMES.has(invocation.name)) return []
  if (invocation.denied || invocation.status === 'denied' || invocation.status === 'pending')
    return []
  if (invocation.toolPreview?.artifacts) return invocation.toolPreview.artifacts
  if (!invocation.result || !CREATE_COMMAND.test(commandOf(invocation))) return []
  const refs: ArtifactCreatedRef[] = []
  const seen = new Set<string>()
  const add = (found: ArtifactCreatedRef): void => {
    if (seen.has(found.ref)) return
    seen.add(found.ref)
    refs.push(found)
  }
  for (const output of outputsOf(invocation)) {
    const json = jsonRef(output)
    if (json) add(json)
    for (const m of output.matchAll(CREATED_LINE)) add({ ref: m[1], title: m[2] })
  }
  return refs
}

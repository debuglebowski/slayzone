import { findRefs, type RefMatch } from './grammar'

/** Plain text cut into prose and references; code stays prose. */
export type RefSegment = string | RefMatch

const FENCE = /^ {0,3}(`{3,}|~{3,})/

function splitProse(prose: string, out: RefSegment[]): void {
  // Odd indices of the split are inline code spans: kept verbatim.
  prose.split(/(`+[^`]*?`+)/).forEach((part, i) => {
    if (i % 2 === 1 || !part) {
      if (part) out.push(part)
      return
    }
    let at = 0
    for (const m of findRefs(part)) {
      if (m.start > at) out.push(part.slice(at, m.start))
      out.push(m)
      at = m.end
    }
    if (at < part.length) out.push(part.slice(at))
  })
}

/**
 * Plain text (a user's prompt, a question in the Inbox) as prose and references. Fenced
 * code blocks and inline code spans are left whole. Joining every segment's text gives
 * `text` back.
 */
export function splitRefs(text: string): RefSegment[] {
  const out: RefSegment[] = []
  let prose = ''
  let code = ''
  let fence: string | null = null
  // Each line keeps its own line break, so the pieces join back to `text`.
  for (const line of text.split(/(?<=\n)/)) {
    const marker = FENCE.exec(line)?.[1]
    if (fence) {
      code += line
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        out.push(code)
        code = ''
        fence = null
      }
    } else if (marker) {
      if (prose) splitProse(prose, out)
      prose = ''
      fence = marker
      code = line
    } else {
      prose += line
    }
  }
  if (prose) splitProse(prose, out)
  if (code) out.push(code)
  return mergeText(out)
}

/** Adjacent prose pieces joined (code pieces are prose too). */
function mergeText(segments: RefSegment[]): RefSegment[] {
  const out: RefSegment[] = []
  for (const s of segments) {
    const last = out[out.length - 1]
    if (typeof s === 'string' && typeof last === 'string') out[out.length - 1] = last + s
    else out.push(s)
  }
  return out
}

import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { findRefs, refText, type RefTarget } from '@slayzone/refs'
import { getWindowedLineStrings, mapStringIndex } from './web-link-provider'

/**
 * SlayZone references in terminal output (`@slayzone/refs`): `task:1a2b3c4d`,
 * `slayzone://artifact/…`. Only the explicit forms: a bare UUID in a terminal is as often
 * a session or request id as a task, and GitHub URLs are the web link provider's.
 */
export class RefLinkProvider implements ILinkProvider {
  constructor(
    private _terminal: Terminal,
    private _activate: (event: MouseEvent, target: RefTarget) => void,
    private _hover?: (event: MouseEvent, text: string) => void,
    private _leave?: (event: MouseEvent, text: string) => void
  ) {}

  provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void): void {
    const lineIndex = bufferLineNumber - 1
    const [lines, topLineIndex] = getWindowedLineStrings(lineIndex, this._terminal)
    const joined = lines.join('')
    if (!joined) {
      callback(undefined)
      return
    }
    const links: ILink[] = []
    for (const m of findRefs(joined)) {
      if (m.form !== 'prefixed' && m.form !== 'scheme') continue
      const [startY, startX] = mapStringIndex(this._terminal, topLineIndex, 0, m.start)
      const [endY, endX] = mapStringIndex(this._terminal, topLineIndex, 0, m.end)
      if (startY === -1 || endY === -1) continue
      // Only links that touch the line asked for (the window spans its wrapped lines).
      if (endY < lineIndex || startY > lineIndex) continue
      const target: RefTarget = { kind: m.kind, ref: m.ref, ...(m.repo ? { repo: m.repo } : {}) }
      links.push({
        range: { start: { x: startX + 1, y: startY + 1 }, end: { x: endX, y: endY + 1 } },
        text: m.text,
        decorations: { underline: false, pointerCursor: true },
        activate: (event: MouseEvent) => this._activate(event, target),
        hover: this._hover
          ? (event: MouseEvent) => this._hover!(event, refText(target))
          : undefined,
        leave: this._leave
          ? (event: MouseEvent, text: string) => this._leave!(event, text)
          : undefined
      })
    }
    callback(links.length > 0 ? links : undefined)
  }
}

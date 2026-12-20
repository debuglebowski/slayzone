import type { ChatAttachment } from '@slayzone/terminal-contracts'

/** Path-only agents get one Markdown link per file before the typed message. */
export async function withAttachmentPaths(
  text: string,
  files: readonly ChatAttachment[],
  getFilePath: (artifactId: string) => Promise<string | null>
): Promise<{ text: string; missing: number }> {
  if (files.length === 0) return { text, missing: 0 }
  const resolved = await Promise.all(
    files.map(async (ref) => ({ ref, path: await getFilePath(ref.artifactId) }))
  )
  const refs = resolved
    .filter((r): r is { ref: ChatAttachment; path: string } => r.path !== null)
    .map(
      ({ ref, path }) =>
        `${ref.kind === 'image' ? '!' : ''}[${ref.name.replace(/[\r\n]/g, ' ')}](${path})`
    )
    .join('\n')
  // Join only what is there: no file left means just the text.
  return {
    text: [refs, text].filter(Boolean).join('\n\n'),
    missing: resolved.filter((r) => r.path === null).length
  }
}

/** The toast for files whose paths no longer resolve. */
export function missingFilesMessage(missing: number): string {
  return `${missing} file${missing === 1 ? '' : 's'} no longer available — skipping`
}

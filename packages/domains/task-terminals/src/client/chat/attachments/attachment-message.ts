import type { ChatAttachment } from '@slayzone/terminal-contracts'

/**
 * A message with images, as it goes to an agent that takes them as paths
 * (`attachments: 'paths'`, and terminal agents): each image's file path as a markdown
 * image, one per line, then a blank line, then the text. `missing`: images whose file is
 * gone, left out.
 */
export async function withImagePaths(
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
    .map((r) => `![${r.ref.name}](${r.path})`)
    .join('\n')
  // Join only what is there: no image left means just the text.
  return {
    text: [refs, text].filter(Boolean).join('\n\n'),
    missing: resolved.filter((r) => r.path === null).length
  }
}

/** The toast for images `withImagePaths` left out. */
export function missingImagesMessage(missing: number): string {
  return `${missing} image${missing === 1 ? '' : 's'} no longer available — skipping`
}

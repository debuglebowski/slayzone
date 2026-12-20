import type { ChatAttachment } from '@slayzone/terminal-contracts'

/** Reads an attached file's bytes. Supplied by the composition root (it owns the artifact store). */
export interface ChatAttachmentReader {
  /** A private copy of the sealed version on this agent's machine. */
  materialize?(ref: ChatAttachment): Promise<string>
  /** The bytes with that content hash, else the artifact's current version. Rejects when gone. */
  read(ref: { artifactId: string; contentHash?: string }): Promise<Uint8Array>
}

let registeredReader: ChatAttachmentReader | undefined

/** Called once by the composition root, before any chat agent starts. */
export function setChatAttachmentReader(reader: ChatAttachmentReader | undefined): void {
  registeredReader = reader
}

export function getChatAttachmentReader(): ChatAttachmentReader | undefined {
  return registeredReader
}

export async function readAttachment(
  a: ChatAttachment,
  reader: ChatAttachmentReader
): Promise<Uint8Array> {
  try {
    return await reader.read(
      a.contentHash
        ? { artifactId: a.artifactId, contentHash: a.contentHash }
        : { artifactId: a.artifactId }
    )
  } catch {
    throw new Error(
      `${a.name} is no longer available (it was deleted or moved). Remove it and attach it again.`
    )
  }
}

export function attachmentPathPrefix(file: ChatAttachment): string {
  return `Attached file ${JSON.stringify(file.name)} at `
}

/** A separate block keeps the user's command last and file metadata out of the stored draft. */
export async function attachmentPathText(
  file: ChatAttachment,
  reader: ChatAttachmentReader
): Promise<string> {
  if (!reader.materialize) throw new Error('Update the agent computer to attach this file.')
  let path: string
  try {
    path = await reader.materialize(file)
  } catch (error) {
    throw new Error(`Could not prepare ${file.name} for the agent. Attach it again.`, {
      cause: error
    })
  }
  return `${attachmentPathPrefix(file)}${JSON.stringify(path)}\n`
}

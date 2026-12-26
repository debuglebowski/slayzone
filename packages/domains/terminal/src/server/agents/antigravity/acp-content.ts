/**
 * Converts SlayZone outbox `UserContentBlock[]` into ACP `session/prompt`
 * content blocks (`text`, `image`, `resource`).
 *
 * @module agents/antigravity/acp-content
 */
import {
  attachmentSizeError,
  sniffAttachment,
  type UserContentBlock
} from '@slayzone/terminal-contracts'
import {
  attachmentPathText,
  readAttachment,
  type ChatAttachmentReader
} from '../chat-attachment-reader'
import type { AcpPromptContentBlock } from './acp-protocol'

/** Build ACP prompt content blocks at write time. */
export async function buildAcpPrompt(
  content: readonly UserContentBlock[],
  reader: ChatAttachmentReader | undefined
): Promise<AcpPromptContentBlock[]> {
  const prompt: AcpPromptContentBlock[] = []
  for (const block of content) {
    if (block.type === 'text') {
      prompt.push({ type: 'text', text: block.text })
      continue
    }
    const file = block.attachment
    if (!reader) {
      throw new Error('This hub cannot read attached files. Send the message without them.')
    }
    if (file.kind === 'file') {
      prompt.push({ type: 'text', text: await attachmentPathText(file, reader) })
      continue
    }
    if (file.kind === 'text') {
      const bytes = await readAttachment(file, reader)
      const tooBig = attachmentSizeError('text', file.name, bytes.length)
      if (tooBig) throw new Error(tooBig)
      const text = Buffer.from(bytes).toString('utf8')
      prompt.push({
        type: 'resource',
        resource: {
          uri: `file:///${encodeURIComponent(file.name)}`,
          mimeType: file.mediaType || 'text/plain',
          text
        }
      })
      continue
    }
    const bytes = await readAttachment(file, reader)
    const sniff = sniffAttachment(bytes, file.name)
    if (sniff.kind !== 'image') throw new Error(`${file.name} is not a supported image.`)
    const tooBig = attachmentSizeError('image', file.name, bytes.length)
    if (tooBig) throw new Error(tooBig)
    prompt.push({
      type: 'image',
      data: Buffer.from(bytes).toString('base64'),
      mimeType: sniff.mediaType
    })
  }
  return prompt
}

/**
 * Keep supported inputs native, resizing images as needed. When a file
 * can't go inline, preserve the original for the agent to read from disk.
 *
 * @module task-terminals/client/chat/attachments/prepare-attachment
 */
import {
  CHAT_ATTACHMENT_LIMITS,
  attachmentEncodedBytes,
  attachmentFormat,
  CHAT_ATTACHMENT_KINDS,
  CHAT_ATTACHMENT_SAMPLE_BYTES,
  CHAT_FILE,
  sniffAttachment,
  type ChatAttachmentKind,
  type ChatAttachmentMediaType
} from '@slayzone/terminal-contracts'

/** Image decode + re-encode. The browser one uses `createImageBitmap` + `OffscreenCanvas`. */
export interface ImageCodec {
  /** Natural size, or null when this platform can't decode the image. */
  size(image: Blob): Promise<{ width: number; height: number } | null>
  /** Re-encode, scaled down (never up) to fit `maxDimension` on its long side. */
  encode(
    image: Blob,
    opts: { maxDimension: number; type: 'image/png' | 'image/jpeg'; quality?: number }
  ): Promise<Blob>
}

export type PreparedAttachment = {
  file: File
  kind: ChatAttachmentKind
  mediaType: ChatAttachmentMediaType
}

/** Keep the existing image decoder ceiling. Larger inputs still upload as files. */
const MAX_IMAGE_DECODE_BYTES = 64 * 1024 * 1024
/** JPEG qualities tried, in order, when an image is still too big. */
const JPEG_QUALITIES = [0.85, 0.7, 0.55] as const
/** Then the long side shrinks by this factor per round. */
const SHRINK = 0.75
const MAX_SHRINK_ROUNDS = 4

function renamed(name: string, type: 'image/png' | 'image/jpeg'): string {
  const ext = type === 'image/png' ? '.png' : '.jpg'
  const dot = name.lastIndexOf('.')
  return (dot > 0 ? name.slice(0, dot) : name || 'image') + ext
}

function fitsImageLimit(bytes: number): boolean {
  return (
    attachmentEncodedBytes({ kind: 'image', size: bytes }) <=
    CHAT_ATTACHMENT_LIMITS.imageMaxBase64Bytes
  )
}

async function shrinkImage(
  file: File,
  dims: { width: number; height: number },
  codec: ImageCodec,
  keepPng: boolean
): Promise<PreparedAttachment> {
  let maxDimension = Math.min(
    CHAT_ATTACHMENT_LIMITS.imageMaxDimension,
    Math.max(dims.width, dims.height)
  )
  const first = keepPng ? ('image/png' as const) : ('image/jpeg' as const)
  const firstBlob = await codec.encode(file, {
    maxDimension,
    type: first,
    ...(first === 'image/jpeg' ? { quality: 0.9 } : {})
  })
  if (fitsImageLimit(firstBlob.size)) {
    return {
      file: new File([firstBlob], renamed(file.name, first), { type: first }),
      kind: 'image',
      mediaType: first
    }
  }
  for (let round = 0; round <= MAX_SHRINK_ROUNDS; round++) {
    for (const quality of JPEG_QUALITIES) {
      const blob = await codec.encode(file, { maxDimension, type: 'image/jpeg', quality })
      if (fitsImageLimit(blob.size)) {
        return {
          file: new File([blob], renamed(file.name, 'image/jpeg'), { type: 'image/jpeg' }),
          kind: 'image',
          mediaType: 'image/jpeg'
        }
      }
    }
    maxDimension = Math.floor(maxDimension * SHRINK)
  }
  return { file, ...CHAT_FILE }
}

export async function prepareAttachmentFile(
  file: File,
  codec: ImageCodec,
  kinds: readonly ChatAttachmentKind[] = CHAT_ATTACHMENT_KINDS
): Promise<PreparedAttachment> {
  const original = { file, ...CHAT_FILE }
  if (file.size > MAX_IMAGE_DECODE_BYTES) return original
  const head = await file.slice(0, CHAT_ATTACHMENT_SAMPLE_BYTES).arrayBuffer()
  const sniff = sniffAttachment(new Uint8Array(head), file.name)
  if (sniff.kind !== 'image' && !(sniff.kind === 'unsupported' && sniff.convertibleImage)) {
    return { file, ...attachmentFormat(sniff, file.size, kinds) }
  }
  if (!kinds.includes('image')) return original
  try {
    const dims = await codec.size(file)
    if (!dims) return original
    if (
      sniff.kind === 'image' &&
      Math.max(dims.width, dims.height) <= CHAT_ATTACHMENT_LIMITS.imageMaxDimension &&
      fitsImageLimit(file.size)
    ) {
      return { file, kind: 'image', mediaType: sniff.mediaType }
    }
    // Try lossless PNG first, except for photos already in JPEG format.
    return await shrinkImage(
      file,
      dims,
      codec,
      sniff.kind !== 'image' || sniff.mediaType !== 'image/jpeg'
    )
  } catch {
    // A decoder or canvas failure only prevents inline display.
    return original
  }
}

/** The renderer's codec (Electron and browsers). */
export const browserImageCodec: ImageCodec = {
  async size(image) {
    try {
      const bitmap = await createImageBitmap(image)
      const dims = { width: bitmap.width, height: bitmap.height }
      bitmap.close()
      return dims
    } catch {
      return null
    }
  },
  async encode(image, { maxDimension, type, quality }) {
    const bitmap = await createImageBitmap(image)
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close()
      throw new Error('no 2d canvas')
    }
    if (type === 'image/jpeg') {
      // JPEG has no alpha: transparent pixels would turn black.
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    return canvas.convertToBlob({ type, ...(quality !== undefined ? { quality } : {}) })
  }
}

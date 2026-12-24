import { useRef, useState } from 'react'
import { safeRandomUUID, toast, useStableCallback } from '@slayzone/ui'
import { extractFilesFromDataTransfer, useArtifactUpload } from '@slayzone/editor/hooks'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import {
  CHAT_IMAGE_MEDIA_TYPES,
  CHAT_FILE,
  CHAT_FILE_CONFIRM_BYTES,
  CHAT_FILE_HUB_TOO_OLD,
  chatCapabilitiesForMode,
  type ChatAttachment,
  type ChatImageMediaType
} from '@slayzone/terminal-contracts'
import { useTRPCClient } from '../../trpc'
import { browserImageCodec, prepareAttachmentFile, type ImageCodec } from './prepare-attachment'

export interface PendingAttachment {
  key: string
  name: string
}

export interface UseChatAttachmentsOpts {
  taskId: string
  tabId?: string
  mode: string
  /** Files ready to send (uploaded task artifacts), in the order they were given. */
  onAdded: (attachments: ChatAttachment[]) => void
  /** A file was refused or its upload failed (the reason was toasted). */
  onFailed?: () => void
  /** Nothing is pending anymore: the last file was added (after `onAdded`) or refused. */
  onSettled?: () => void
  /** Image decode/encode; the browser's by default (tests inject one). */
  codec?: ImageCodec
}

export interface UseChatAttachmentsResult {
  confirmation: {
    largeFiles: File[]
    confirm: () => Promise<void>
    cancel: () => void
  } | null
  /** Files being checked / uploaded right now. */
  pending: PendingAttachment[]
  isDragging: boolean
  addFiles: (files: File[]) => Promise<void>
  onDragEnter: (e: React.DragEvent) => void
  onDragOver: (e: React.DragEvent) => void
  onDragLeave: () => void
  onDrop: (e: React.DragEvent) => void
  onPaste: (e: React.ClipboardEvent) => void
}

function imageMediaType(type: string): ChatImageMediaType {
  return (CHAT_IMAGE_MEDIA_TYPES as readonly string[]).includes(type)
    ? (type as ChatImageMediaType)
    : 'image/png'
}

/**
 * Picker, paste and drop all go through the same confirmation and upload.
 * Path-only agents need originals, structured agents also take inline blocks.
 */
export function useChatAttachments({
  taskId,
  tabId,
  mode,
  onAdded,
  onFailed,
  onSettled,
  codec = browserImageCodec
}: UseChatAttachmentsOpts): UseChatAttachmentsResult {
  const capabilities = chatCapabilitiesForMode(mode)
  const policy = capabilities.attachments
  const trpcClient = useTRPCClient()
  const { uploadFiles } = useArtifactUpload(taskId, {
    folderName: 'Uploads',
    ...(policy === 'blocks' && tabId ? { chatTabId: tabId } : {})
  })
  const [selection, setSelection] = useState<File[] | null>(null)
  const [pending, setPending] = useState<PendingAttachment[]>([])
  // Files in flight, counted in handlers: `onSettled` fires the moment it hits 0.
  const inFlight = useRef(0)
  const [isDragging, setIsDragging] = useState(false)
  // Nested dragenter/leave pairs (children of the panel): written in handlers only.
  const dragDepth = useRef(0)

  /** The uploaded file, or throws with why it can't be attached. */
  const attachOne = async (file: File): Promise<ChatAttachment> => {
    const prepared =
      policy === 'blocks'
        ? await prepareAttachmentFile(file, codec, capabilities.attachmentKinds)
        : file.type.startsWith('image/')
          ? { file, kind: 'image' as const, mediaType: imageMediaType(file.type) }
          : { file, ...CHAT_FILE }
    // A path-based agent only ever gets the path as text, which every hub takes.
    if (
      policy === 'blocks' &&
      prepared.kind === 'file' &&
      !(await hubFeatureOrThrow(
        trpcClient as unknown as Parameters<typeof hubFeatureOrThrow>[0],
        'chat-any-file'
      ))
    )
      throw new Error(CHAT_FILE_HUB_TOO_OLD)
    const [ref] = await uploadFiles([prepared.file])
    if (!ref) throw new Error('Upload did not return a file.')
    return {
      artifactId: ref.id,
      name: ref.title,
      kind: prepared.kind,
      mediaType: prepared.mediaType,
      size: prepared.file.size
    }
  }

  const upload = useStableCallback(async (files: File[]): Promise<void> => {
    const batch = files.map((file) => ({
      key: safeRandomUUID(),
      name: file.name || 'pasted file',
      file
    }))
    inFlight.current += batch.length
    setPending((prev) => [...prev, ...batch.map(({ key, name }) => ({ key, name }))])
    // Keep at most one upload buffer alive per selection, in picker order.
    const added: ChatAttachment[] = []
    for (const { key, name, file } of batch) {
      try {
        added.push(await attachOne(file))
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        toast(`Attaching ${name} failed: ${why}`)
        setPending((prev) => prev.filter((p) => p.key !== key))
        onFailed?.()
      }
    }
    inFlight.current -= batch.length
    if (added.length > 0) {
      // Added and no longer pending in ONE commit: nothing ever reads "nothing
      // pending" without the files in the composer.
      const done = new Set(batch.map((b) => b.key))
      setPending((prev) => prev.filter((p) => !done.has(p.key)))
      onAdded(added)
    }
    if (inFlight.current === 0) onSettled?.()
  })

  const addFiles = useStableCallback(async (files: File[]) => {
    if (!files.length) return
    if (files.some((file) => file.size > CHAT_FILE_CONFIRM_BYTES)) {
      setSelection(files)
      return
    }
    await upload(files)
  })

  const confirmation = selection && {
    largeFiles: selection.filter((file) => file.size > CHAT_FILE_CONFIRM_BYTES),
    cancel: () => setSelection(null),
    confirm: async () => {
      setSelection(null)
      await upload(selection)
    }
  }

  const onDragEnter = useStableCallback((e: React.DragEvent) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current += 1
    if (dragDepth.current === 1) setIsDragging(true)
  })
  const onDragOver = useStableCallback((e: React.DragEvent) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
  const onDragLeave = useStableCallback(() => {
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setIsDragging(false)
  })
  const onDrop = useStableCallback((e: React.DragEvent) => {
    const files = extractFilesFromDataTransfer(e.dataTransfer)
    dragDepth.current = 0
    setIsDragging(false)
    if (files.length === 0) return
    e.preventDefault()
    void addFiles(files)
  })
  const onPaste = useStableCallback((e: React.ClipboardEvent) => {
    const clip = e.clipboardData
    // A copy from Office / Sheets carries its text AND a picture of it: the text wins.
    if (clip.types.includes('text/html') && clip.getData('text/plain').trim() !== '') {
      return
    }
    const files = extractFilesFromDataTransfer(clip)
    if (files.length === 0) return
    e.preventDefault()
    void addFiles(files)
  })

  return {
    confirmation,
    pending,
    isDragging,
    addFiles,
    onDragEnter,
    onDragOver,
    onDragLeave,
    onDrop,
    onPaste
  }
}

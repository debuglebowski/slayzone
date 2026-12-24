/* The composer's ＋ uploads photos and files to the task's hub. */
import type { ChatAttachment, ChatCapabilities } from '@slayzone/terminal-contracts'
import { hubFeatureOrThrow } from '@slayzone/transport/client'
import { useState } from 'react'
import { pickUploads, type UploadSource } from '../artifacts/pick-uploads'
import { useTRPCClient } from '../trpc'
import { attachFile } from './attach-files'
import { useChatUploadTarget } from './ChatUploadTarget'

export type AttachSource = UploadSource

export interface ChatAttach {
  /** Uploads on their way. */
  uploading: number
  pick: (source: AttachSource) => void
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Null when this chat can't attach (no hub to upload to, or no attachments for this agent). */
export function useChatAttach({
  taskId,
  caps,
  onAttached,
  notify
}: {
  taskId: string
  caps: ChatCapabilities
  onAttached: (files: readonly ChatAttachment[]) => void
  notify: (message: string) => void
}): ChatAttach | null {
  const target = useChatUploadTarget()
  const client = useTRPCClient()
  const [uploading, setUploading] = useState(0)
  if (!target || caps.attachmentKinds.length === 0) return null
  const pick = (source: AttachSource) => {
    pickUploads(source)
      .then(async (files) => {
        setUploading((n) => n + files.length)
        for (const file of files) {
          // Native alerts are modal. Resolve each pick before presenting the next.
          try {
            const anyFile = await hubFeatureOrThrow(
              client as unknown as Parameters<typeof hubFeatureOrThrow>[0],
              'chat-any-file'
            )
            const kinds = caps.attachmentKinds.filter((kind) => kind !== 'file' || anyFile)
            const attachment = await attachFile(target, taskId, file, kinds)
            if (attachment) onAttached([attachment])
          } catch (error) {
            notify(`Couldn't attach ${file.name}: ${messageOf(error)}`)
          } finally {
            setUploading((n) => n - 1)
          }
        }
      })
      .catch((err: unknown) => notify(messageOf(err)))
  }
  return { uploading, pick }
}

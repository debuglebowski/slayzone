import { safeRandomUUID } from '@slayzone/ui'
import { useMemo } from 'react'
import type { ArtifactRef, ArtifactUploader } from '@slayzone/editor/hooks'
import { CHAT_UPLOAD_PART_BYTES } from '../shared/chat-upload'
import { useTRPCClient } from './trpc'

/**
 * This feature's implementation of the editor's `ArtifactUploader` contract
 * (paste/drop image upload into editors). The composing app registers it once
 * via the editor's `registerArtifactUploader` before its first render — the
 * editor is mounted by task + task-terminals, not by this package, so the app
 * (which depends on all three) is the one place that can bind it.
 */
export function useArtifactUploader(): ArtifactUploader {
  const trpcClient = useTRPCClient()
  return useMemo(
    (): ArtifactUploader => ({
      getOrCreateFolder: async (taskId, name) => {
        const folder = await trpcClient.artifacts.foldersGetOrCreateByName.mutate({ taskId, name })
        return folder?.id ?? null
      },
      uploadBlob: async ({ taskId, title, bytes, folderId, chatTabId }) => {
        let created: ArtifactRef | null = null
        // Older hubs can still take native attachments (including 10 MiB PDFs).
        if (chatTabId && bytes.length > 10 * 1024 * 1024) {
          const operationId = safeRandomUUID()
          // The computer verifies this digest before publishing the last part.
          const digest = await crypto.subtle.digest(
            'SHA-256',
            bytes.buffer instanceof ArrayBuffer
              ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
              : bytes.slice()
          )
          const sha256 = Array.from(new Uint8Array(digest), (b) =>
            b.toString(16).padStart(2, '0')
          ).join('')
          const info = { taskId, title, chatTabId, operationId, sha256, size: bytes.length }
          for (let offset = 0; offset < bytes.length; offset += CHAT_UPLOAD_PART_BYTES) {
            created = await trpcClient.artifacts.uploadChatChunk.mutate({
              ...info,
              offset,
              bytes: bytes.slice(offset, offset + CHAT_UPLOAD_PART_BYTES)
            })
          }
        } else {
          created = await trpcClient.artifacts.uploadBlob.mutate({
            taskId,
            title,
            bytes,
            folderId,
            ...(chatTabId ? { chatTabId, operationId: safeRandomUUID() } : {})
          })
        }
        // Narrowed to the contract's public shape — the procedure returns the
        // full TaskArtifact row, but upload callers only ever consume {id, title}.
        return created ? { id: created.id, title: created.title } : null
      },
      getFilePath: (artifactId) => trpcClient.artifacts.getFilePath.query({ id: artifactId })
    }),
    [trpcClient]
  )
}

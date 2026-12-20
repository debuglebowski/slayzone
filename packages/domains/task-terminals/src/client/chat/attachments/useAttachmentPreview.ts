import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useArtifactUpload } from '@slayzone/editor/hooks'
import { useHubId } from '@slayzone/transport/client'
import { toArtifactFileUrl } from '@slayzone/platform/slz-file-url'
import type { ChatAttachment } from '@slayzone/terminal-contracts'

/** Resolve an artifact path once. Hover content mounts this only while open. */
export function useAttachmentPreview(attachment: ChatAttachment) {
  const { getFilePath } = useArtifactUpload(null)
  const hubId = useHubId()
  const { data: path, isPending } = useQuery({
    queryKey: ['chat-attachment-path', attachment.artifactId],
    // A computer-held path can be a data URL containing the entire file.
    enabled: attachment.kind === 'image',
    queryFn: () => getFilePath(attachment.artifactId),
    staleTime: Infinity
  })
  return {
    path: path ?? null,
    src:
      attachment.kind === 'image' && path
        ? toArtifactFileUrl(hubId, attachment.artifactId, path, attachment.contentHash)
        : null,
    loading: isPending
  }
}

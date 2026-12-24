/* Upload originals as task artifacts. Only inline formats supported by the agent. */
import { Alert } from 'react-native'
import type { TaskArtifact } from '@slayzone/task-contracts'
import {
  type ChatAttachment,
  type ChatAttachmentKind,
  attachmentFormat,
  CHAT_FILE_CONFIRM_BYTES,
  CHAT_FILE_HUB_TOO_OLD,
  CHAT_ATTACHMENT_SAMPLE_BYTES,
  formatAttachmentSize,
  sniffAttachment
} from '@slayzone/terminal-contracts'
import { File } from 'expo-file-system'
import type { HubTarget } from '../artifacts/hub-rest'
import type { PickedFile } from '../artifacts/pick-uploads'
import { uploadArtifact } from '../artifacts/upload'

function confirmLargeFile(name: string, size: number): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Attach large file?',
      `${name} (${formatAttachmentSize(size)}) is over ${formatAttachmentSize(CHAT_FILE_CONFIRM_BYTES)}. Uploading it may take a while.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Attach', onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

export interface AttachDeps {
  /** The file's size and its first bytes. */
  read: (uri: string) => { size: number; head: Uint8Array }
  upload: (target: HubTarget, taskId: string, file: PickedFile) => Promise<TaskArtifact>
}

export const deviceAttachDeps: AttachDeps = {
  read: (uri) => {
    const file = new File(uri)
    const handle = file.open()
    try {
      return {
        size: file.size,
        head: handle.readBytesSync(Math.min(CHAT_ATTACHMENT_SAMPLE_BYTES, file.size))
      }
    } finally {
      handle.close()
    }
  },
  upload: (target, taskId, file) => uploadArtifact(target, { taskId, file })
}

/**
 * Null when the user declines a large upload; throws with why a file can't be attached.
 * `kinds`: what the agent takes, without `file` on a hub that predates it.
 */
export async function attachFile(
  target: HubTarget,
  taskId: string,
  file: PickedFile,
  kinds: readonly ChatAttachmentKind[],
  deps: AttachDeps = deviceAttachDeps
): Promise<ChatAttachment | null> {
  const { size, head } = deps.read(file.uri)
  const format = attachmentFormat(sniffAttachment(head, file.name), size, kinds)
  if (!kinds.includes(format.kind)) throw new Error(CHAT_FILE_HUB_TOO_OLD)
  if (size > CHAT_FILE_CONFIRM_BYTES && !(await confirmLargeFile(file.name, size))) return null
  const artifact = await deps.upload(target, taskId, file)
  return {
    artifactId: artifact.id,
    name: file.name,
    ...format,
    size
  }
}

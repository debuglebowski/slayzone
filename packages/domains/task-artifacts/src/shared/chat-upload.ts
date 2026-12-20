/** Keep each renderer → hub call comfortably within a WebSocket frame. */
export const CHAT_UPLOAD_PART_BYTES = 4 * 1024 * 1024

export interface ChatUploadPart {
  taskId: string
  chatTabId: string
  title: string
  operationId: string
  sha256: string
  size: number
  offset: number
  bytes: Uint8Array
}

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@slayzone/ui'
import { CHAT_FILE_CONFIRM_BYTES, formatAttachmentSize } from '@slayzone/terminal-contracts'
import type { UseChatAttachmentsResult } from './useChatAttachments'

export function LargeFileConfirmation({
  confirmation
}: Pick<UseChatAttachmentsResult, 'confirmation'>) {
  if (!confirmation) return null
  const { largeFiles, cancel, confirm } = confirmation
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) cancel()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Attach large {largeFiles.length === 1 ? 'file' : 'files'}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {largeFiles.length === 1 ? 'This file is' : 'These files are'} over{' '}
            {formatAttachmentSize(CHAT_FILE_CONFIRM_BYTES)}. Uploading the selection to this task
            may take a while.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {largeFiles.map((file, i) => (
            <li className="flex items-baseline justify-between gap-3" key={i}>
              <span className="break-all">{file.name || 'Pasted file'}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatAttachmentSize(file.size)}
              </span>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault()
              void confirm()
            }}
          >
            Attach
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

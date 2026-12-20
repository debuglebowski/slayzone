import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Textarea
} from '@slayzone/ui'

/**
 * "Set blocked with comment": marks the task blocked with a reason (empty: none).
 * Opens on the task's current comment: render it only while open, so each opening
 * starts from that comment.
 */
export function BlockedCommentDialog({
  open,
  onOpenChange,
  initialComment,
  subject,
  onSubmit
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialComment: string | null
  subject?: string
  /** The trimmed comment, or null when left empty. */
  onSubmit: (comment: string | null) => void
}): React.JSX.Element {
  const [comment, setComment] = useState(initialComment ?? '')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent instant={!!subject} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{subject ? 'Block selected tasks' : 'Set blocked with comment'}</DialogTitle>
          {subject && <DialogDescription className="truncate">{subject}</DialogDescription>}
        </DialogHeader>
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={subject ? 'Reason (optional)' : 'Why is this task blocked?'}
          rows={3}
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onSubmit(comment.trim() || null)
              onOpenChange(false)
            }}
          >
            Set blocked
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

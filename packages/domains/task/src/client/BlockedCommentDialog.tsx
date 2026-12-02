import { useState } from 'react'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, Textarea } from '@slayzone/ui'

/**
 * "Set blocked with comment": marks the task blocked with a reason (empty: none).
 * Opens on the task's current comment: render it only while open, so each opening
 * starts from that comment.
 */
export function BlockedCommentDialog({
  open,
  onOpenChange,
  initialComment,
  onSubmit
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialComment: string | null
  /** The trimmed comment, or null when left empty. */
  onSubmit: (comment: string | null) => void
}): React.JSX.Element {
  const [comment, setComment] = useState(initialComment ?? '')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Set blocked with comment</DialogTitle>
        </DialogHeader>
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Why is this task blocked?"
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

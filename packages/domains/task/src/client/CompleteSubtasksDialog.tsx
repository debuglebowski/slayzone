import { useDialogStore } from '@slayzone/dialogs'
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

/** "Mark its open subtasks done too?" — mounted once by the app shell. */
export function CompleteSubtasksDialog() {
  const prompt = useDialogStore((s) => s.completeSubtasksPrompt)
  const close = useDialogStore((s) => s.closeCompleteSubtasksPrompt)
  const count = prompt?.openCount ?? 0
  const noun = count === 1 ? 'subtask' : 'subtasks'
  const subject = prompt?.parentTitle ? `“${prompt.parentTitle}”` : 'The completed task'

  return (
    <AlertDialog open={!!prompt} onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Mark open {noun} done too?</AlertDialogTitle>
          <AlertDialogDescription>
            {subject} still has {count} open {noun}.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Leave open</AlertDialogCancel>
          <AlertDialogAction
            autoFocus
            onClick={() => {
              const confirm = prompt?.confirm
              close()
              void confirm?.()
            }}
          >
            Mark done
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

import { CornerUpLeft } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@slayzone/ui'

/**
 * The title row's Back to Todo button: amber text on an amber tint, shown while the task
 * needs you. Named for the column it moves the task to (`target`, the project's Todo
 * column); a click moves it there — "not now".
 */
export function BackToTodoButton({
  target,
  onBackToTodo
}: {
  target: string
  onBackToTodo: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid="back-to-todo"
          onClick={onBackToTodo}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md pl-2 pr-3 text-xs bg-warning/10 text-warning transition-colors hover:bg-warning/15 data-[state=open]:bg-warning/15 window-no-drag"
        >
          <CornerUpLeft className="size-3.5" />
          Back to {target}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">Not now: move this task back to {target}</TooltipContent>
    </Tooltip>
  )
}

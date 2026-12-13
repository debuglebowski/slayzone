import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  type StatusOption
} from '@slayzone/ui'
import { priorityOptions } from '@slayzone/task-contracts'
import type { ActionConfig } from '../../shared'

export function TaskActionFields({
  action,
  update,
  statuses,
  tags
}: {
  action: ActionConfig
  update: (key: string, value: unknown) => void
  statuses: StatusOption[]
  tags: { id: string; name: string }[]
}) {
  if (action.type === 'set_task_status')
    return (
      <Select
        value={(action.params.status as string) ?? ''}
        onValueChange={(value) => update('status', value)}
      >
        <SelectTrigger aria-label="Set status to" className="w-full">
          <SelectValue placeholder="Choose status" />
        </SelectTrigger>
        <SelectContent>
          {statuses.map(({ value, label, icon: Icon, iconClass }) => (
            <SelectItem key={value} value={value}>
              <Icon className={'size-3.5 ' + iconClass} />
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )

  const selectedTags = (action.params.tagIds as string[] | undefined) ?? []
  return (
    <fieldset className="space-y-2 rounded-md border p-2">
      <legend className="px-1 text-xs text-muted-foreground">New task defaults</legend>
      <label className="block space-y-1 text-xs">
        <span>Title</span>
        <Input
          value={(action.params.title as string) ?? ''}
          onChange={(event) => update('title', event.target.value)}
        />
      </label>
      <label className="block space-y-1 text-xs">
        <span>Description</span>
        <Textarea
          value={(action.params.description as string) ?? ''}
          onChange={(event) => update('description', event.target.value)}
        />
      </label>
      <Select
        value={String(action.params.priority ?? 3)}
        onValueChange={(value) => update('priority', Number(value))}
      >
        <SelectTrigger aria-label="Priority">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {priorityOptions.map(({ value, label }) => (
            <SelectItem key={value} value={String(value)}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {tags.length > 0 && (
        <div className="space-y-1">
          <Label className="text-xs">Tags</Label>
          <div className="flex flex-wrap gap-1">
            {tags.map(({ id, name }) => (
              <Button
                key={id}
                type="button"
                size="sm"
                className="h-6"
                aria-pressed={selectedTags.includes(id)}
                variant={selectedTags.includes(id) ? 'secondary' : 'outline'}
                onClick={() =>
                  update(
                    'tagIds',
                    selectedTags.includes(id)
                      ? selectedTags.filter((tag) => tag !== id)
                      : [...selectedTags, id]
                  )
                }
              >
                {name}
              </Button>
            ))}
          </div>
        </div>
      )}
    </fieldset>
  )
}

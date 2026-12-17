import { formatDate, toLocalIsoDate } from '@slayzone/date-format'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import { CalendarIcon } from 'lucide-react'
import { isFullTaskRow, type Task } from '@slayzone/task-contracts'
import { getDefaultStatus } from '@slayzone/projects-contracts'
import {
  updateTaskSchema,
  type UpdateTaskFormData,
  priorityOptions
} from '@slayzone/task-contracts'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@slayzone/ui'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@slayzone/ui'
import { Input } from '@slayzone/ui'
import { Textarea } from '@slayzone/ui'
import { Button } from '@slayzone/ui'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@slayzone/ui'
import { Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import { Calendar } from '@slayzone/ui'
import { buildStatusOptions, cn } from '@slayzone/ui'

interface EditTaskDialogProps {
  task: Task | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onUpdated: (task: Task) => void
}

export function EditTaskDialog({
  task: givenTask,
  open,
  onOpenChange,
  onUpdated
}: EditTaskDialogProps): React.JSX.Element {
  const trpc = useTRPC()
  // A board card row carries no description: edit the task's full row, never a
  // description it lacks (a save would write that blank over the real one).
  const needsFull = !!givenTask && !isFullTaskRow(givenTask)
  const fullQuery = useQuery(
    trpc.task.get.queryOptions({ id: givenTask?.id ?? '' }, { enabled: open && needsFull })
  )
  const task = needsFull ? (fullQuery.data ?? null) : givenTask
  const updateMutation = useMutation(trpc.task.update.mutationOptions())
  const projectsQuery = useQuery(trpc.projects.list.queryOptions(undefined, { enabled: open }))
  const projects = projectsQuery.data ?? []
  const form = useForm<UpdateTaskFormData>({
    resolver: zodResolver(updateTaskSchema),
    defaultValues: {
      id: '',
      title: '',
      description: null,
      status: 'inbox',
      priority: 3,
      dueDate: null
    }
  })

  // Reset form when task changes
  useEffect(() => {
    if (task) {
      form.reset({
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        dueDate: task.due_date
      })
    }
  }, [task, form])

  const selectedProject = projects.find((project) => project.id === task?.project_id)
  const projectStatusOptions = buildStatusOptions(selectedProject?.columns_config)

  useEffect(() => {
    if (!task) return
    const currentStatus = form.getValues('status')
    if (!projectStatusOptions.some((option) => option.value === currentStatus)) {
      form.setValue('status', getDefaultStatus(selectedProject?.columns_config))
    }
  }, [task, projectStatusOptions, selectedProject, form])

  const onSubmit = async (data: UpdateTaskFormData): Promise<void> => {
    const updated = await updateMutation.mutateAsync({
      id: data.id,
      title: data.title,
      description: data.description,
      status: data.status,
      priority: data.priority,
      dueDate: data.dueDate
    })
    onUpdated(updated)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Task</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Title</FormLabel>
                  <FormControl>
                    <Input {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="status"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Status</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {projectStatusOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="priority"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Priority</FormLabel>
                    <Select
                      onValueChange={(v) => field.onChange(Number(v))}
                      value={field.value ? String(field.value) : '3'}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {priorityOptions.map((opt) => (
                          <SelectItem key={opt.value} value={String(opt.value)}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="dueDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Due Date</FormLabel>
                  <Popover>
                    <PopoverTrigger asChild>
                      <FormControl>
                        <Button
                          variant="outline"
                          className={cn(
                            'w-full justify-start text-left font-normal',
                            !field.value && 'text-muted-foreground'
                          )}
                        >
                          <CalendarIcon className="mr-2 size-4" />
                          {field.value ? formatDate(new Date(field.value), 'long') : 'No due date'}
                        </Button>
                      </FormControl>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={field.value ? new Date(field.value) : undefined}
                        onSelect={(date) => field.onChange(date ? toLocalIsoDate(date) : null)}
                      />
                    </PopoverContent>
                  </Popover>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

import { formatDate, toLocalIsoDate } from '@slayzone/date-format'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation } from '@tanstack/react-query'
import { useHubIdForProject, useHubOwnershipStore } from '@slayzone/transport/client'
import { useTRPC, useClientForProject } from './trpc'
import { toast } from '@slayzone/ui'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { CalendarIcon, Plus } from 'lucide-react'
import type { CreateTaskInput, Task } from '@slayzone/task-contracts'
import type { CreateTaskDraft } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { CreateTagDialog } from '@slayzone/tags/client'
import { getDefaultStatus } from '@slayzone/projects-contracts'
import { useTrack } from '@slayzone/telemetry/client'
import {
  createTaskSchema,
  type CreateTaskFormData,
  priorityOptions
} from '@slayzone/task-contracts'
import { buildCreateTaskFormDefaults } from './createTaskFormDefaults'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@slayzone/ui'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@slayzone/ui'
import { Input } from '@slayzone/ui'
import { Textarea } from '@slayzone/ui'
import { Button } from '@slayzone/ui'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@slayzone/ui'
import { Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import { Calendar } from '@slayzone/ui'
import { Checkbox } from '@slayzone/ui'
import { ProjectSelect } from '@slayzone/projects'
import { useProjectPeople, useSharingStatus } from '@slayzone/projects/client'
import { buildStatusOptions, cn, formatKeysForDisplay, isPrimaryModifier } from '@slayzone/ui'
import { withDefaultPanelLayout } from './layouts/newTaskLayout'

const NOBODY = '__nobody__'

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

interface CreateTaskDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (task: Task) => void
  onCreatedAndOpen?: (task: Task) => void
  draft?: CreateTaskDraft
  tags: Tag[]
  onTagCreated?: (tag: Tag) => void
  /**
   * The cross-hub union of projects (from the board hook). Passed in because the
   * dialog's own `projects.list` only reaches the ambient hub, so a project
   * owned by another hub would be invisible here — including one a draft names.
   * Omitted → fall back to the ambient query (single-hub callers unchanged).
   */
  projects?: Project[]
}

export function CreateTaskDialog({
  open,
  onOpenChange,
  onCreated,
  onCreatedAndOpen,
  draft,
  tags,
  onTagCreated,
  projects: projectsProp
}: CreateTaskDialogProps): React.JSX.Element {
  const { trackTask } = useTrack()
  const trpc = useTRPC()
  const [createTagOpen, setCreateTagOpen] = useState(false)
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('__none__')
  // The hub user to assign (T-100), one of the project's people; NOBODY = unassigned.
  const [assigneeUserId, setAssigneeUserId] = useState<string>(NOBODY)
  const form = useForm<CreateTaskFormData>({
    resolver: zodResolver(createTaskSchema),
    defaultValues: buildCreateTaskFormDefaults(draft)
  })

  // Reset form only when dialog transitions from closed → open
  const prevOpenRef = useRef(false)
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      form.reset(buildCreateTaskFormDefaults(draft))
      setAssigneeUserId(NOBODY)
    }
    prevOpenRef.current = open
  }, [open, draft, form])

  const projectsQuery = useQuery(
    trpc.projects.list.queryOptions(undefined, { enabled: open && !projectsProp })
  )
  const projects = projectsProp ?? projectsQuery.data ?? []

  const selectedProjectId = form.watch('projectId')
  const selectedProject = projects.find((project) => project.id === selectedProjectId)
  const projectStatusOptions = buildStatusOptions(selectedProject?.columns_config)

  // Assignee: only on a hub with login, and only the selected project's people. A
  // project whose people this hub cannot list (another hub's) gets no picker.
  const sharing = useSharingStatus()
  const { people } = useProjectPeople(selectedProjectId, open && sharing.enabled)
  const showAssignee = sharing.enabled && people.length > 0
  // A person picked for another project is not one of this one's.
  useEffect(() => {
    if (assigneeUserId !== NOBODY && !people.some((p) => p.id === assigneeUserId))
      setAssigneeUserId(NOBODY)
  }, [people, assigneeUserId])

  // ── Multi-hub routing ─────────────────────────────────────────────────────
  // A task row is FK-bound to its project (`tasks.project_id REFERENCES
  // projects(id)`), and the project lives in exactly ONE hub's DB. The dialog is
  // mounted in the app shell — i.e. under the DEFAULT hub's scope — so it must
  // resolve its client from the SELECTED PROJECT rather than from the ambient
  // scope; otherwise creating on another hub's project fails the foreign key.
  // Every call below (templates, the worktree pre-flight, create, tags) follows
  // the same client, because they all describe the same row.
  const projectHubId = useHubIdForProject(selectedProjectId)
  const client = useClientForProject(selectedProjectId)

  const createMutation = useMutation({
    // The user's default layout (step 10) rides along; a template's layout wins hub-side.
    mutationFn: async (input: CreateTaskInput) =>
      client.task.create.mutate(await withDefaultPanelLayout(input))
  })
  const setTagsMutation = useMutation({
    mutationFn: (input: { taskId: string; tagIds: string[] }) =>
      client.tags.setForTask.mutate(input)
  })

  // Fetch templates when project changes. Skip on close so UI doesn't mutate during exit animation.
  // The hub id is part of the key: two hubs can hold different templates for
  // different projects, and a shared key would serve one hub's list for the other.
  const templatesQuery = useQuery({
    queryKey: ['template.getByProject', projectHubId ?? 'ambient', selectedProjectId ?? ''],
    queryFn: () => client.template.getByProject.query({ projectId: selectedProjectId ?? '' }),
    enabled: open && !!selectedProjectId
  })
  const templates = open && selectedProjectId ? (templatesQuery.data ?? []) : []

  // Select the project's default template (or none) whenever the loaded list changes.
  useEffect(() => {
    if (!open) return
    if (!selectedProjectId) {
      setSelectedTemplateId('__none__')
      return
    }
    if (!templatesQuery.data) return
    const def = templatesQuery.data.find((t) => t.is_default)
    setSelectedTemplateId(def?.id ?? '__none__')
  }, [open, selectedProjectId, templatesQuery.data])

  // Apply template values to form when template changes
  useEffect(() => {
    const tmpl = templates.find((t) => t.id === selectedTemplateId)
    if (!tmpl) return
    if (tmpl.default_status && projectStatusOptions.some((o) => o.value === tmpl.default_status)) {
      form.setValue('status', tmpl.default_status)
    }
    if (tmpl.default_priority != null) {
      form.setValue('priority', tmpl.default_priority)
    }
  }, [selectedTemplateId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const currentStatus = form.getValues('status')
    if (!projectStatusOptions.some((option) => option.value === currentStatus)) {
      form.setValue('status', getDefaultStatus(selectedProject?.columns_config))
    }
  }, [projectStatusOptions, selectedProject, form])

  const createTask = async (
    data: CreateTaskFormData,
    opts?: { statusOverride?: Task['status']; andOpen?: boolean }
  ): Promise<void> => {
    const isAutoCreateEnabledForProject = async (projectId: string): Promise<boolean> => {
      // Both reads come from the owning hub — the worktree is provisioned on
      // that hub's host, and its per-project override lives in its DB.
      const [globalSetting, projectList] = await Promise.all([
        client.settings.get.query({ key: 'auto_create_worktree_on_task_create' }),
        client.projects.list.query()
      ])
      const project = projectList.find((p) => p.id === projectId)
      const override = project?.auto_create_worktree_on_task_create
      if (override === 1) return true
      if (override === 0) return false
      return globalSetting === '1'
    }

    let shouldAutoCreateWorktree = false
    try {
      shouldAutoCreateWorktree = await isAutoCreateEnabledForProject(data.projectId)
    } catch {
      shouldAutoCreateWorktree = false
    }

    // A refused create keeps the dialog (and what was typed) and says why; thrown
    // past here it is an unhandled rejection and the button just does nothing.
    let task: Task
    try {
      task = await createMutation.mutateAsync({
        projectId: data.projectId,
        title: data.title,
        description: data.description || undefined,
        status: opts?.statusOverride ?? data.status,
        priority: data.priority,
        dueDate: data.dueDate ?? undefined,
        assigneeUserId: showAssignee && assigneeUserId !== NOBODY ? assigneeUserId : undefined,
        templateId: selectedTemplateId === '__none__' ? undefined : selectedTemplateId,
        // "Create and open" — lets the hub hand it the project's warm agent.
        openAfterCreate: !!(opts?.andOpen && onCreatedAndOpen)
      })
    } catch (error) {
      toast.error(`Couldn't create the task: ${errorMessage(error)}`)
      return
    }
    // Record the new row's hub before anything can open it. Its owning hub's
    // board reload has not landed yet, so without this the tab would resolve to
    // the default hub and load its detail from the wrong DB.
    if (projectHubId) useHubOwnershipStore.getState().noteTaskHub(task.id, projectHubId)
    if (data.tagIds.length > 0) {
      // The task exists by now: a tag failure must not strand it unopened.
      await setTagsMutation
        .mutateAsync({ taskId: task.id, tagIds: data.tagIds })
        .catch((error: unknown) => {
          toast.error(`Created "${task.title}", but its tags were not set: ${errorMessage(error)}`)
        })
    }
    if (shouldAutoCreateWorktree && !task.has_worktree) {
      window.alert(
        'Task created, but worktree auto-create failed. You can add one from the Git panel.'
      )
    }

    if (shouldAutoCreateWorktree && task.has_worktree) {
      trackTask(task.id, 'worktree_created', { auto_vs_manual: 'auto' })
    }
    toast.success(`Created "${task.title}"`)
    if (opts?.andOpen && onCreatedAndOpen) {
      onCreatedAndOpen(task)
    } else {
      onCreated(task)
    }
  }

  const onSubmit = async (data: CreateTaskFormData): Promise<void> => {
    await createTask(data)
  }

  // Get selected tags for display
  const selectedTagIds = form.watch('tagIds')
  const selectedTags = tags.filter((t) => selectedTagIds.includes(t.id))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-[575px]"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          const input = document.querySelector<HTMLInputElement>('[name="title"]')
          input?.focus()
        }}
        onCloseAutoFocus={(e) => {
          // Keep focus control in the task view (terminal/editor) when closing after create.
          e.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>Create Task</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isPrimaryModifier(e) && e.shiftKey) {
                e.preventDefault()
                form.handleSubmit(onSubmit)()
              } else if (e.key === 'Enter' && isPrimaryModifier(e)) {
                e.preventDefault()
                if (onCreatedAndOpen) {
                  form.handleSubmit((data) => createTask(data, { andOpen: true }))()
                } else {
                  form.handleSubmit(onSubmit)()
                }
              }
            }}
            className="space-y-4"
          >
            {templates.length > 0 && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Template</label>
                <Select value={selectedTemplateId} onValueChange={setSelectedTemplateId}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None</SelectItem>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                        {t.is_default ? ' (default)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Title</FormLabel>
                  <FormControl>
                    <Input {...field} autoFocus placeholder="Task title" />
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
                    <Textarea {...field} placeholder="Optional description" />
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
                        <SelectTrigger className="w-full">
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
                      value={String(field.value)}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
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
                          {field.value ? formatDate(new Date(field.value), 'long') : 'Pick a date'}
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

            {showAssignee && (
              <div className="space-y-1.5" data-testid="create-task-assignee">
                <label className="text-sm font-medium">Assignee</label>
                <Select value={assigneeUserId} onValueChange={setAssigneeUserId}>
                  <SelectTrigger className="w-full" data-testid="create-task-assignee-trigger">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NOBODY}>Nobody</SelectItem>
                    {people.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name || p.email}
                        {p.id === sharing.userId ? ' (me)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <FormField
              control={form.control}
              name="tagIds"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Tags</FormLabel>
                  <Popover>
                    <PopoverTrigger asChild>
                      <FormControl>
                        <Button variant="outline" className="w-full justify-start">
                          {selectedTags.length === 0 ? (
                            <span className="text-muted-foreground">Select tags...</span>
                          ) : (
                            <div className="flex gap-1">
                              {selectedTags.slice(0, 3).map((tag) => (
                                <span
                                  key={tag.id}
                                  className="rounded px-2 py-1 text-sm font-medium"
                                  style={{ backgroundColor: tag.color, color: tag.text_color }}
                                >
                                  {tag.name}
                                </span>
                              ))}
                              {selectedTags.length > 3 && (
                                <span className="text-xs text-muted-foreground">
                                  +{selectedTags.length - 3}
                                </span>
                              )}
                            </div>
                          )}
                        </Button>
                      </FormControl>
                    </PopoverTrigger>
                    <PopoverContent className="w-[200px] p-1.5" align="start">
                      {tags.length > 0 && (
                        <div className="space-y-0.5">
                          {tags.map((tag) => (
                            <label
                              key={tag.id}
                              className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-muted/50"
                            >
                              <Checkbox
                                checked={field.value.includes(tag.id)}
                                onCheckedChange={(checked) => {
                                  const newValue = checked
                                    ? [...field.value, tag.id]
                                    : field.value.filter((id: string) => id !== tag.id)
                                  field.onChange(newValue)
                                }}
                              />
                              <span
                                className="rounded px-2 py-1 text-sm font-medium"
                                style={{ backgroundColor: tag.color, color: tag.text_color }}
                              >
                                {tag.name}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                      <div className={tags.length > 0 ? 'border-t mt-1.5 pt-1' : ''}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start text-muted-foreground h-7 px-1.5"
                          onClick={() => setCreateTagOpen(true)}
                        >
                          <Plus className="h-3.5 w-3.5 mr-1.5" />
                          New tag
                        </Button>
                      </div>
                    </PopoverContent>
                  </Popover>
                  <CreateTagDialog
                    open={createTagOpen}
                    onOpenChange={setCreateTagOpen}
                    projectId={selectedProjectId}
                    existingTags={tags}
                    onCreated={(tag) => {
                      onTagCreated?.(tag)
                      field.onChange([...field.value, tag.id])
                    }}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="projectId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Project</FormLabel>
                  <FormControl>
                    <ProjectSelect
                      value={field.value}
                      onChange={field.onChange}
                      projects={projectsProp}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <div className="flex-1" />
              <Button type="submit" variant={onCreatedAndOpen ? 'outline' : 'default'}>
                Create
                <kbd className="ml-2 opacity-70" style={{ fontFamily: 'system-ui' }}>
                  {formatKeysForDisplay(onCreatedAndOpen ? 'shift+mod+enter' : 'mod+enter')}
                </kbd>
              </Button>
              {onCreatedAndOpen && (
                <Button
                  type="button"
                  onClick={() => form.handleSubmit((data) => createTask(data, { andOpen: true }))()}
                >
                  Create + open
                  <kbd className="ml-2 text-muted-foreground" style={{ fontFamily: 'system-ui' }}>
                    {formatKeysForDisplay('mod+enter')}
                  </kbd>
                </Button>
              )}
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

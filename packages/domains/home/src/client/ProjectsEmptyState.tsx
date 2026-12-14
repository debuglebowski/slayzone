import type React from 'react'
import { Bot, FolderGit2, FolderPlus, ListTodo, Plus, SquareKanban } from 'lucide-react'
import { Button } from '@slayzone/ui'
import { openCreateProject } from '@slayzone/projects'

const NEXT_STEPS = [
  { icon: FolderGit2, title: 'Pick a folder', detail: 'Usually a git repo on your computer' },
  { icon: ListTodo, title: 'Add tasks', detail: 'Plan the work on the board' },
  { icon: Bot, title: 'Start an agent', detail: 'Each task gets its own agent and terminal' }
] as const

/**
 * Home with no projects at all (a first run, or every project deleted): the one
 * thing to do is create a project, so it fills the page and opens the Create
 * Project dialog directly. The Sync buttons open it on that start option.
 */
export function ProjectsEmptyState(): React.JSX.Element {
  return (
    <div
      data-testid="projects-empty-state"
      className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-8 window-no-drag"
    >
      <div className="w-full max-w-lg flex flex-col items-center text-center">
        <div className="mb-6 flex size-14 items-center justify-center rounded-2xl border border-border bg-surface-2 shadow-sm">
          <FolderPlus className="size-6 text-foreground" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Create your first project</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          A project is a folder on your computer. Its tasks run their AI agents and terminals there.
        </p>
        <Button
          size="lg"
          className="mt-6"
          onClick={() => openCreateProject(null, { startMode: 'scratch' })}
        >
          <Plus />
          Create project
        </Button>

        <div className="mt-8 flex w-full items-center gap-3 text-xs text-muted-foreground">
          <div className="h-px flex-1 bg-border" />
          or bring your tasks from
          <div className="h-px flex-1 bg-border" />
        </div>
        <div className="mt-4 flex gap-2">
          <Button
            variant="outline"
            onClick={() => openCreateProject(null, { startMode: 'github' })}
          >
            <SquareKanban />
            GitHub Projects
          </Button>
          <Button
            variant="outline"
            onClick={() => openCreateProject(null, { startMode: 'linear' })}
          >
            <ListTodo />
            Linear
          </Button>
        </div>

        <ol className="mt-12 grid w-full grid-cols-3 gap-3 text-left">
          {NEXT_STEPS.map((step, i) => (
            <li key={step.title} className="rounded-lg border border-border bg-surface-1 p-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <step.icon className="size-3.5" />
                Step {i + 1}
              </div>
              <p className="mt-2 text-sm font-medium">{step.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{step.detail}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

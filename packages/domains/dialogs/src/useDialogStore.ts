import { create } from 'zustand'
import type { CreateTaskDraft } from '@slayzone/task-contracts'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'

/** A folder of a Projects block: the block (in its space) and the folder. */
export interface ProjectFolderTarget {
  spaceId: string
  blockId: string
  folder: { id: string; name: string }
}

export interface SearchFileContext {
  /**
   * Whose files: the search runs on the computer that holds them — the task's
   * computer for a task, the project's for the project view.
   */
  target: { taskId: string } | { projectId: string }
  projectPath: string
  openFile: (path: string) => void
}

/**
 * "Mark its open subtasks done too?" — asked after a parent task was moved to a
 * completed status while it still has open subtasks. `confirm` closes them.
 */
export interface CompleteSubtasksPrompt {
  /** Open subtasks (all levels) that `confirm` would mark done. */
  openCount: number
  /** Title of the completed parent when there is exactly one, for the dialog text. */
  parentTitle: string | null
  confirm: () => void | Promise<void>
}

interface DialogState {
  // Create task
  createTaskOpen: boolean
  createTaskDraft: CreateTaskDraft
  openCreateTask: (draft?: CreateTaskDraft) => void
  closeCreateTask: () => void

  // Edit task
  editingTask: Task | null
  openEditTask: (task: Task) => void
  closeEditTask: () => void

  // Delete task
  deletingTask: Task | null
  openDeleteTask: (task: Task) => void
  closeDeleteTask: () => void

  // Create project
  createProjectOpen: boolean
  /** The hub the dialog opens on (a hub's Settings → Projects); null = the default hub. */
  createProjectHubId: string | null
  openCreateProject: (hubId?: string | null) => void
  closeCreateProject: () => void

  // Delete project
  deletingProject: Project | null
  openDeleteProject: (project: Project) => void
  closeDeleteProject: () => void

  // Move a project to another hub
  projectTransferMode: 'move' | 'copy'
  movingProjectToHub: Project | null
  openMoveProjectToHub: (project: Project, mode?: 'move' | 'copy') => void
  closeMoveProjectToHub: () => void

  relocatingProject: Project | null
  openRelocateProject: (project: Project) => void
  closeRelocateProject: () => void

  // Configure view: a view's settings, over its view page (the view is shown first)
  configuringViewId: string | null
  openConfigureView: (viewId: string) => void
  closeConfigureView: () => void

  // Project folder settings: a folder of one Projects block (`project-folders.ts`)
  groupSettingsTarget: ProjectFolderTarget | null
  openGroupSettings: (target: ProjectFolderTarget) => void
  closeGroupSettings: () => void

  // Simple booleans
  onboardingOpen: boolean
  openOnboarding: () => void
  closeOnboarding: () => void

  changelogOpen: boolean
  openChangelog: () => void
  closeChangelog: () => void

  feedbackOpen: boolean
  openFeedback: () => void
  closeFeedback: () => void

  shortcutsOpen: boolean
  openShortcuts: () => void
  closeShortcuts: () => void

  searchOpen: boolean
  searchFileContext: SearchFileContext | null
  openSearch: (payload?: { fileContext?: SearchFileContext }) => void
  closeSearch: () => void

  completeTaskDialogOpen: boolean
  openCompleteTaskDialog: () => void
  closeCompleteTaskDialog: () => void

  completeSubtasksPrompt: CompleteSubtasksPrompt | null
  openCompleteSubtasksPrompt: (prompt: CompleteSubtasksPrompt) => void
  closeCompleteSubtasksPrompt: () => void

  showAnimatedTour: boolean
  openAnimatedTour: () => void
  closeAnimatedTour: () => void

  terminalsOpen: boolean
  openTerminals: () => void
  closeTerminals: () => void
}

export const useDialogStore = create<DialogState>()((set) => ({
  createTaskOpen: false,
  createTaskDraft: {},
  openCreateTask: (draft) => set({ createTaskOpen: true, createTaskDraft: draft ?? {} }),
  closeCreateTask: () => set({ createTaskOpen: false, createTaskDraft: {} }),

  editingTask: null,
  openEditTask: (task) => set({ editingTask: task }),
  closeEditTask: () => set({ editingTask: null }),

  deletingTask: null,
  openDeleteTask: (task) => set({ deletingTask: task }),
  closeDeleteTask: () => set({ deletingTask: null }),

  createProjectOpen: false,
  createProjectHubId: null,
  openCreateProject: (hubId = null) => set({ createProjectOpen: true, createProjectHubId: hubId }),
  closeCreateProject: () => set({ createProjectOpen: false, createProjectHubId: null }),

  deletingProject: null,
  openDeleteProject: (project) => set({ deletingProject: project }),
  closeDeleteProject: () => set({ deletingProject: null }),

  projectTransferMode: 'move',
  movingProjectToHub: null,
  openMoveProjectToHub: (project, mode = 'move') =>
    set({ movingProjectToHub: project, projectTransferMode: mode }),
  closeMoveProjectToHub: () => set({ movingProjectToHub: null }),

  relocatingProject: null,
  openRelocateProject: (project) => set({ relocatingProject: project }),
  closeRelocateProject: () => set({ relocatingProject: null }),

  configuringViewId: null,
  openConfigureView: (viewId) => set({ configuringViewId: viewId }),
  closeConfigureView: () => set({ configuringViewId: null }),

  groupSettingsTarget: null,
  openGroupSettings: (target) => set({ groupSettingsTarget: target }),
  closeGroupSettings: () => set({ groupSettingsTarget: null }),

  onboardingOpen: false,
  openOnboarding: () => set({ onboardingOpen: true }),
  closeOnboarding: () => set({ onboardingOpen: false }),

  changelogOpen: false,
  openChangelog: () => set({ changelogOpen: true }),
  closeChangelog: () => set({ changelogOpen: false }),

  feedbackOpen: false,
  openFeedback: () => set({ feedbackOpen: true }),
  closeFeedback: () => set({ feedbackOpen: false }),

  shortcutsOpen: false,
  openShortcuts: () => set({ shortcutsOpen: true }),
  closeShortcuts: () => set({ shortcutsOpen: false }),

  searchOpen: false,
  searchFileContext: null,
  openSearch: (payload) =>
    set({ searchOpen: true, searchFileContext: payload?.fileContext ?? null }),
  closeSearch: () => set({ searchOpen: false, searchFileContext: null }),

  completeTaskDialogOpen: false,
  openCompleteTaskDialog: () => set({ completeTaskDialogOpen: true }),
  closeCompleteTaskDialog: () => set({ completeTaskDialogOpen: false }),

  completeSubtasksPrompt: null,
  openCompleteSubtasksPrompt: (prompt) => set({ completeSubtasksPrompt: prompt }),
  closeCompleteSubtasksPrompt: () => set({ completeSubtasksPrompt: null }),

  showAnimatedTour: false,
  openAnimatedTour: () => set({ showAnimatedTour: true }),
  closeAnimatedTour: () => set({ showAnimatedTour: false }),

  terminalsOpen: false,
  openTerminals: () => set({ terminalsOpen: true }),
  closeTerminals: () => set({ terminalsOpen: false })
}))

import { create } from 'zustand'
import type { CreateTaskDraft } from '@slayzone/task-contracts'
import type { Task } from '@slayzone/task-contracts'
import type { ColumnConfig, Project, ProjectStartMode } from '@slayzone/projects-contracts'
import type {
  CompleteEnterAction,
  CompletePinnedDefault,
  CompletePrDefault,
  CompleteSubtasksDefault,
  CompleteWorktreeDefault,
  CompletionLinks,
  PrChoice,
  PrMergeStrategy
} from '@slayzone/task-contracts'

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

/** One row of the Complete dialog's subtask list (tree order). */
export interface CompletionSubtaskRow {
  id: string
  /** The task being completed that this subtask is under. */
  rootId: string
  title: string
  /** Its current status (an id of its project's workflow; the dialog shows its icon). */
  status: string
  /** Levels below the completed task: 1 = a direct subtask. */
  depth: number
  /**
   * False for a subtask that is already closed but has open subtasks of its own: shown
   * for context (the tree stays connected), never changed.
   */
  selectable: boolean
}

/** What the user picked in the Complete dialog. */
export type CompletionChoice =
  | { kind: 'cancel' }
  | {
      kind: 'complete'
      subtaskIds: string[]
      /** Unpin the pinned tasks being completed (`pinnedTaskIds`). */
      unpin: boolean
      /** What to do with each task's worktree and PR (only tasks that have one). */
      linked: CompletionLinkedChoice[]
      mergeStrategy: PrMergeStrategy
    }

/** One task's linked choices in the Complete dialog. */
export interface CompletionLinkedChoice {
  taskId: string
  removeWorktree: boolean
  /** The user ticked removal of a worktree that loses work, knowing it. */
  discardChanges: boolean
  pr: PrChoice
}

/**
 * The Complete dialog's question: complete these tasks, and which of their open
 * subtasks too. Asked before the status changes; `resolve` answers it once.
 */
export interface CompletionRequest {
  /** Distinct per request: a new question starts a fresh dialog state. */
  id: number
  /** The tasks being completed (one for most actions, several for a bulk move). */
  tasks: Array<{ id: string; title: string; columns?: ColumnConfig[] | null }>
  /** Their subtasks, in tree order; empty when none is open. */
  subtasks: CompletionSubtaskRow[]
  /** Completing also closes the task's tab (Complete & Close, ⌘⇧D). */
  closesTab: boolean
  /** The tasks being completed whose agent is replying right now: completing stops it. */
  midReplyTaskIds?: string[]
  /** The tasks being completed that are pinned; the dialog asks whether to unpin them. */
  pinnedTaskIds: string[]
  /** The user's pinned default (`COMPLETE_PINNED_SETTING`), as the dialog opens. */
  pinnedBehavior: CompletePinnedDefault
  /** Saves the pinned default; the dialog's Settings calls it. */
  setPinnedBehavior: (value: CompletePinnedDefault) => void
  /** The user's default (`COMPLETE_SUBTASKS_SETTING`), as the dialog opens. */
  defaultBehavior: CompleteSubtasksDefault
  /** Saves a new default; the dialog's picker calls it. */
  setDefaultBehavior: (value: CompleteSubtasksDefault) => void
  /** What Enter does (`COMPLETE_ENTER_ACTION_SETTING`), as the dialog opens. */
  enterAction: CompleteEnterAction
  /** Saves what Enter does; the Complete button's menu calls it. */
  setEnterAction: (value: CompleteEnterAction) => void
  /**
   * What is linked to the tasks (worktree, PR): null — nothing to read; `loading` —
   * read on the hub while the dialog is open (`requestCompletion` takes the promise).
   */
  links: CompletionLinks[] | 'loading' | null
  /** The user's worktree / PR defaults (`COMPLETE_WORKTREE_SETTING`, `COMPLETE_PR_SETTING`). */
  worktreeBehavior: CompleteWorktreeDefault
  setWorktreeBehavior: (value: CompleteWorktreeDefault) => void
  prBehavior: CompletePrDefault
  setPrBehavior: (value: CompletePrDefault) => void
  resolve: (choice: CompletionChoice) => void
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
  /** The start option the dialog opens on; null = whatever it shows already. */
  createProjectStartMode: ProjectStartMode | null
  openCreateProject: (hubId?: string | null, options?: { startMode?: ProjectStartMode }) => void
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

  /**
   * Complete & Close (⌘⇧D, palette) asked for the active task: the app shell runs it,
   * which opens the Complete dialog (`requestCompletion`).
   */
  completeActiveTaskRequested: boolean
  requestCompleteActiveTask: () => void
  clearCompleteActiveTaskRequest: () => void

  /** The open Complete dialog's question (`requestCompletion`), or null. */
  completionRequest: CompletionRequest | null
  /**
   * Asks the Complete dialog; resolves with the user's choice. A request already open
   * is cancelled first, so at most one waits.
   */
  requestCompletion: (
    request: Omit<CompletionRequest, 'id' | 'resolve' | 'links'> & {
      /** Read while the dialog shows (`loading` until it lands; a failure: none). */
      links: CompletionLinks[] | Promise<CompletionLinks[]> | null
    }
  ) => Promise<CompletionChoice>
  /** Answers the open request and closes the dialog. */
  resolveCompletion: (choice: CompletionChoice) => void

  showAnimatedTour: boolean
  openAnimatedTour: () => void
  closeAnimatedTour: () => void

  terminalsOpen: boolean
  openTerminals: () => void
  closeTerminals: () => void
}

let completionSeq = 0

export const useDialogStore = create<DialogState>()((set, get) => ({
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
  createProjectStartMode: null,
  openCreateProject: (hubId = null, options) =>
    set({
      createProjectOpen: true,
      createProjectHubId: hubId,
      createProjectStartMode: options?.startMode ?? null
    }),
  closeCreateProject: () =>
    set({ createProjectOpen: false, createProjectHubId: null, createProjectStartMode: null }),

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

  completeActiveTaskRequested: false,
  requestCompleteActiveTask: () => set({ completeActiveTaskRequested: true }),
  clearCompleteActiveTaskRequest: () => set({ completeActiveTaskRequested: false }),

  completionRequest: null,
  requestCompletion: (request) =>
    new Promise<CompletionChoice>((resolve) => {
      get().completionRequest?.resolve({ kind: 'cancel' })
      completionSeq += 1
      const id = completionSeq
      const { links } = request
      const pending = links instanceof Promise
      set({
        completionRequest: { ...request, links: pending ? 'loading' : links, id, resolve }
      })
      if (pending) {
        const land = (value: CompletionLinks[] | null) => {
          const open = get().completionRequest
          if (open?.id === id) set({ completionRequest: { ...open, links: value } })
        }
        links.then(land, () => land(null))
      }
    }),
  resolveCompletion: (choice) => {
    const open = get().completionRequest
    if (!open) return
    set({ completionRequest: null })
    open.resolve(choice)
  },

  showAnimatedTour: false,
  openAnimatedTour: () => set({ showAnimatedTour: true }),
  closeAnimatedTour: () => set({ showAnimatedTour: false }),

  terminalsOpen: false,
  openTerminals: () => set({ terminalsOpen: true }),
  closeTerminals: () => set({ terminalsOpen: false })
}))

import type { GitTabId } from '@slayzone/task-contracts'

/**
 * What a view tells one of its panels from outside it (a shortcut, the search palette):
 * the project Home's imperative calls (`homeGitPanelRef`, `homeEditorRef`) for a
 * project dashboard's panels. A panel registers its handle when its content mounts; a
 * command sent before that waits for it (the panel was just shown, its code is loading).
 */
export type ViewPanelCommand =
  | { type: 'git-tab'; tab: GitTabId }
  | { type: 'open-file'; filePath: string }
  | { type: 'toggle-search' }
  /** An Artifacts panel's file tree (⇧⌘X). */
  | { type: 'toggle-sidebar' }
  | { type: 'set-sidebar'; visible: boolean }

export interface ViewPanelHandle {
  run: (command: ViewPanelCommand) => void
  /** A Git panel's shown tab. */
  gitTab?: () => GitTabId
}

const handles = new Map<string, ViewPanelHandle>()
const waiting = new Map<string, ViewPanelCommand[]>()

/** A panel's handle, by its instance id; runs what waited for it. Returns the unregister. */
export function registerViewPanelHandle(panelId: string, handle: ViewPanelHandle): () => void {
  handles.set(panelId, handle)
  const queued = waiting.get(panelId)
  waiting.delete(panelId)
  for (const command of queued ?? []) handle.run(command)
  return () => {
    if (handles.get(panelId) === handle) handles.delete(panelId)
  }
}

/** Run `command` on the panel now, or once it registers. */
export function sendViewPanelCommand(panelId: string, command: ViewPanelCommand): void {
  const handle = handles.get(panelId)
  if (handle) {
    handle.run(command)
    return
  }
  const queued = waiting.get(panelId) ?? []
  // One of each kind waits: the latest wins (two quick ⌘⇧G presses, two file picks).
  waiting.set(panelId, [...queued.filter((c) => c.type !== command.type), command])
}

/** A mounted Git panel's shown tab, else null. */
export function viewPanelGitTab(panelId: string): GitTabId | null {
  return handles.get(panelId)?.gitTab?.() ?? null
}

/** What a shown view does for the app (the search palette opening a file in it). */
export interface ViewCommands {
  /** Show the file in the view's Editor (added when it has none). */
  openFile: (filePath: string) => void
}

const views = new Map<string, ViewCommands>()

export function registerViewCommands(viewId: string, commands: ViewCommands): () => void {
  views.set(viewId, commands)
  return () => {
    if (views.get(viewId) === commands) views.delete(viewId)
  }
}

/** The view's commands while it is mounted, else null. */
export function viewCommands(viewId: string): ViewCommands | null {
  return views.get(viewId) ?? null
}

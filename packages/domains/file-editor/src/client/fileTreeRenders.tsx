import {
  File,
  FilePlus,
  FolderPlus,
  Folder,
  FolderOpen,
  Pencil,
  Trash2,
  Scissors,
  Copy,
  CopyPlus,
  ClipboardPaste,
  FolderSearch,
  ArrowUpRight,
  Link2
} from 'lucide-react'
import {
  cn,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  Input,
  formatKeysForDisplay
} from '@slayzone/ui'
import type { DirEntry, GitFileStatus } from '../shared'
import { FileIcon } from './FileIcon'
import {
  INDENT_PX,
  BASE_PAD,
  GIT_STATUS_INFO,
  gitStatusColor,
  compactChildren
} from './EditorFileTree.utils'
import type { VisibleEntry } from './useFileTreeData'
import type { ClipboardState } from './useFileTreeClipboard'
import type { CreatingState } from './useFileTreeCrud'

export function GitStatusBadge({ status }: { status: GitFileStatus | undefined }) {
  if (!status) return null
  const info = GIT_STATUS_INFO[status]
  return (
    <span className={cn('ml-auto text-[10px] font-medium shrink-0', info.colorClass)}>
      {info.letter}
    </span>
  )
}

/** All state/handlers the recursive render functions read — assembled once by the component. */
export interface FileTreeRenderCtx {
  // state / data
  selectedPaths: Set<string>
  focusedPath: string | null
  clipboard: ClipboardState | null
  expandedFolders: Set<string>
  dropTarget: string | null
  renaming: string | null
  renameValue: string
  creating: CreatingState | null
  dirContents: Map<string, DirEntry[]>
  gitStatus: Map<string, GitFileStatus>
  dirGitStatus: Map<string, GitFileStatus>
  activeFilePath: string | null
  osHasFiles: boolean
  visibleEntries: VisibleEntry[]
  // setters / refs
  setRenameValue: (value: string) => void
  setRenaming: (value: string | null) => void
  setCreating: (value: CreatingState | null) => void
  renameInputRef: React.RefObject<HTMLInputElement | null>
  renameValueRef: React.RefObject<string>
  createInputRef: (node: HTMLInputElement | null) => void
  preventAutoFocus: (e: Event) => void
  // handlers
  handleFolderDragOver: (e: React.DragEvent, folderPath: string) => void
  handleFolderDragEnter: (e: React.DragEvent, folderPath: string) => void
  handleFolderDragLeave: (e: React.DragEvent, folderPath: string) => void
  handleFolderDrop: (e: React.DragEvent, targetDir: string) => void
  handleDragStart: (e: React.DragEvent, entry: DirEntry) => void
  handleDragEnd: () => void
  handleEntryClick: (e: React.MouseEvent, entry: DirEntry, chainPaths?: string[]) => void
  handleCreate: (name: string) => void
  handleRename: (oldPath: string, newName: string) => void
  getEffectiveSelection: (entry: DirEntry) => string[]
  startCreate: (parentPath: string, type: 'file' | 'directory') => void
  startRename: (entry: DirEntry) => void
  handleCut: (paths: string[]) => void
  handleCopy: (paths: string[]) => void
  handlePaste: (targetDir: string) => void
  handleDuplicate: (entries: DirEntry[]) => void
  handleCopyPath: (entry: DirEntry, absolute: boolean) => void
  handleRevealInFinder: (entry: DirEntry) => void
  /** False when the workspace lives on another machine — there is no Finder there. */
  canRevealInFinder: boolean
  handleDeleteSelected: (entry: DirEntry) => void
}

export function renderRenameInput(ctx: FileTreeRenderCtx, entryPath: string) {
  const { renameInputRef, renameValue, setRenameValue, renameValueRef, setRenaming, handleRename } =
    ctx
  return (
    <Input
      ref={renameInputRef}
      value={renameValue}
      onChange={(e) => {
        setRenameValue(e.target.value)
        renameValueRef.current = e.target.value
      }}
      // Capture phase: shared Input auto-blurs on Escape before bubble onKeyDown, so clearing the ref here prevents onBlur from committing.
      onKeyDownCapture={(e) => {
        if (e.key === 'Escape') {
          renameValueRef.current = ''
          setRenaming(null)
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') handleRename(entryPath, renameValueRef.current)
      }}
      onBlur={() => {
        if (renameValueRef.current.trim()) handleRename(entryPath, renameValueRef.current)
      }}
      className="h-6 text-xs font-mono py-0 px-1"
      data-testid="rename-input"
    />
  )
}

export function renderContextMenuItems(ctx: FileTreeRenderCtx, entry: DirEntry, isFolder: boolean) {
  const {
    getEffectiveSelection,
    visibleEntries,
    clipboard,
    osHasFiles,
    handleCut,
    handleCopy,
    handlePaste,
    handleDuplicate,
    handleCopyPath,
    handleRevealInFinder,
    canRevealInFinder,
    handleDeleteSelected,
    startCreate,
    startRename
  } = ctx
  const effectivePaths = getEffectiveSelection(entry)
  const effectiveEntries = effectivePaths
    .map((p) => visibleEntries.find((v) => v.entry.path === p)?.entry)
    .filter((e): e is DirEntry => !!e)
  const parentDir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : ''

  return (
    <>
      {isFolder && (
        <>
          <ContextMenuItem onSelect={() => startCreate(entry.path, 'file')}>
            <FilePlus className="size-3 mr-2" /> New file
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => startCreate(entry.path, 'directory')}>
            <FolderPlus className="size-3 mr-2" /> New folder
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuItem onSelect={() => handleCut(effectivePaths)}>
        <Scissors className="size-3 mr-2" /> Cut
        <ContextMenuShortcut>{formatKeysForDisplay('mod+x')}</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => handleCopy(effectivePaths)}>
        <Copy className="size-3 mr-2" /> Copy
        <ContextMenuShortcut>{formatKeysForDisplay('mod+c')}</ContextMenuShortcut>
      </ContextMenuItem>
      {(clipboard || osHasFiles) && (
        <ContextMenuItem onSelect={() => handlePaste(isFolder ? entry.path : parentDir)}>
          <ClipboardPaste className="size-3 mr-2" /> Paste
          <ContextMenuShortcut>{formatKeysForDisplay('mod+v')}</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      <ContextMenuItem
        onSelect={() => handleDuplicate(effectiveEntries.length > 0 ? effectiveEntries : [entry])}
      >
        <CopyPlus className="size-3 mr-2" /> Duplicate
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => startRename(entry)}>
        <Pencil className="size-3 mr-2" /> Rename
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => handleCopyPath(entry, false)}>
        <Link2 className="size-3 mr-2" /> Copy Relative Path
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => handleCopyPath(entry, true)}>
        <Copy className="size-3 mr-2" /> Copy Path
      </ContextMenuItem>
      {canRevealInFinder && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => handleRevealInFinder(entry)}>
            <FolderSearch className="size-3 mr-2" /> Reveal in Finder
          </ContextMenuItem>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" onSelect={() => handleDeleteSelected(entry)}>
        <Trash2 className="size-3 mr-2" /> Delete
      </ContextMenuItem>
    </>
  )
}

/**
 * Root-level create input. Lives here (not inline in EditorFileTree) so the tree
 * component only hands `createInputRef` to render helpers via ctx — using it as a
 * JSX `ref` there too makes React Compiler type it as a ref and bail.
 */
export function renderRootCreateInput(ctx: FileTreeRenderCtx, creating: CreatingState) {
  const { createInputRef, handleCreate, setCreating } = ctx
  return (
    <div className="px-2 py-0.5 flex items-center gap-1.5">
      {creating.type === 'file' ? (
        <File className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <Folder className="size-4 shrink-0 text-amber-500/80" />
      )}
      <Input
        ref={createInputRef}
        placeholder={creating.type === 'file' ? 'filename' : 'folder name'}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleCreate((e.target as HTMLInputElement).value)
          if (e.key === 'Escape') setCreating(null)
        }}
        onBlur={(e) => {
          const v = (e.target as HTMLInputElement).value.trim()
          if (v) handleCreate(v)
        }}
        className="h-6 text-xs font-mono py-0 px-1 border-0 focus-visible:ring-0 shadow-none"
      />
    </div>
  )
}

function indentStyle(depth: number): React.CSSProperties {
  return { paddingLeft: BASE_PAD + depth * INDENT_PX }
}

/** Visual state shared by file and folder rows. */
function rowStateClasses(ctx: FileTreeRenderCtx, entry: DirEntry): string {
  const isSelected = ctx.selectedPaths.has(entry.path)
  const isCut = ctx.clipboard?.mode === 'cut' && ctx.clipboard.paths.includes(entry.path)
  const isOpenFile = entry.type === 'file' && ctx.activeFilePath === entry.path
  return cn(
    'w-full flex items-center gap-1.5 py-0.5 pr-2 text-left rounded-sm outline-none',
    isSelected ? 'bg-primary/15 text-foreground' : 'hover:bg-muted/50',
    !isSelected && isOpenFile && 'bg-muted',
    ctx.focusedPath === entry.path && 'ring-1 ring-inset ring-ring',
    (isCut || entry.ignored) && 'opacity-50'
  )
}

function SymlinkMark() {
  return (
    <span title="Symbolic link" className="shrink-0 text-muted-foreground">
      <ArrowUpRight className="size-3" />
    </span>
  )
}

interface RowVisuals {
  icon: React.ReactNode
  label: string
  status: GitFileStatus | undefined
  onClick: (e: React.MouseEvent) => void
}

/** The draggable row button wrapped in its own context menu. */
function renderRow(ctx: FileTreeRenderCtx, entry: DirEntry, depth: number, visuals: RowVisuals) {
  const isFolder = entry.type === 'directory'
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          data-path={entry.path}
          draggable
          onDragStart={(e) => ctx.handleDragStart(e, entry)}
          onDragEnd={ctx.handleDragEnd}
          onClick={visuals.onClick}
          className={rowStateClasses(ctx, entry)}
          style={indentStyle(depth)}
        >
          {visuals.icon}
          <span
            className={cn(
              'truncate font-mono text-xs',
              entry.ignored && 'italic',
              gitStatusColor(visuals.status)
            )}
          >
            {visuals.label}
          </span>
          {entry.isSymlink && <SymlinkMark />}
          <GitStatusBadge status={visuals.status} />
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={ctx.preventAutoFocus}>
        {renderContextMenuItems(ctx, entry, isFolder)}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Inline "new file / new folder" input shown inside an expanded folder. */
function renderNestedCreateInput(ctx: FileTreeRenderCtx, depth: number) {
  const pending = ctx.creating
  if (!pending) return null
  const wantsFile = pending.type === 'file'
  const submit = (raw: string) => {
    const trimmed = raw.trim()
    if (trimmed) ctx.handleCreate(trimmed)
  }
  return (
    <div className="flex items-center gap-1.5 py-0.5 pr-2" style={indentStyle(depth)}>
      {wantsFile ? (
        <File className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <Folder className="size-4 shrink-0 text-amber-500/80" />
      )}
      <Input
        ref={ctx.createInputRef}
        placeholder={wantsFile ? 'filename' : 'folder name'}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            ctx.setCreating(null)
          } else if (e.key === 'Enter') {
            ctx.handleCreate(e.currentTarget.value)
          }
        }}
        onBlur={(e) => submit(e.currentTarget.value)}
        className="h-6 text-xs font-mono py-0 px-1 border-0 focus-visible:ring-0 shadow-none"
      />
    </div>
  )
}

function renderFolder(
  ctx: FileTreeRenderCtx,
  folder: DirEntry,
  depth: number,
  label: string,
  chain: string[] | undefined
) {
  const open = ctx.expandedFolders.has(folder.path)
  const isDropHover = ctx.dropTarget === folder.path
  const isRenaming = ctx.renaming === folder.path
  const FolderGlyph = open ? FolderOpen : Folder

  const header = isRenaming ? (
    <div className="flex items-center gap-1.5 py-0.5 pr-2" style={indentStyle(depth)}>
      <Folder className="size-4 shrink-0 text-amber-500/80" />
      {renderRenameInput(ctx, folder.path)}
    </div>
  ) : (
    renderRow(ctx, folder, depth, {
      icon: <FolderGlyph className="size-4 shrink-0 text-amber-500/80" />,
      label,
      status: ctx.dirGitStatus.get(folder.path),
      onClick: (e) => ctx.handleEntryClick(e, folder, chain)
    })
  )

  return (
    <div
      key={`dir:${folder.path}`}
      className={cn(isDropHover && 'bg-primary/5 ring-1 ring-inset ring-primary/20 rounded-sm')}
      onDragOver={(e) => ctx.handleFolderDragOver(e, folder.path)}
      onDragEnter={(e) => ctx.handleFolderDragEnter(e, folder.path)}
      onDragLeave={(e) => ctx.handleFolderDragLeave(e, folder.path)}
      onDrop={(e) => ctx.handleFolderDrop(e, folder.path)}
    >
      {header}
      {open &&
        compactChildren(folder.path, ctx.dirContents).map((child) =>
          renderEntry(ctx, child.entry, depth + 1, child.displayName, child.chainPaths)
        )}
      {ctx.creating?.parentPath === folder.path && renderNestedCreateInput(ctx, depth + 1)}
    </div>
  )
}

function renderFile(ctx: FileTreeRenderCtx, file: DirEntry, depth: number, label: string) {
  if (ctx.renaming === file.path) {
    return (
      <div key={`file:${file.path}`} className="py-0.5 pr-2" style={indentStyle(depth)}>
        {renderRenameInput(ctx, file.path)}
      </div>
    )
  }
  return (
    <div key={`file:${file.path}`}>
      {renderRow(ctx, file, depth, {
        icon: <FileIcon fileName={file.name} className="size-4 shrink-0" />,
        label,
        status: ctx.gitStatus.get(file.path),
        onClick: (e) => ctx.handleEntryClick(e, file)
      })}
    </div>
  )
}

/** Render one tree entry (and, for an expanded folder, its subtree). */
export function renderEntry(
  ctx: FileTreeRenderCtx,
  entry: DirEntry,
  depth: number,
  displayName?: string,
  chainPaths?: string[]
) {
  const label = displayName ?? entry.name
  return entry.type === 'directory'
    ? renderFolder(ctx, entry, depth, label, chainPaths)
    : renderFile(ctx, entry, depth, label)
}

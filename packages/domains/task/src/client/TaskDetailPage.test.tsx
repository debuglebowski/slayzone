// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import type { BrowserTabsState } from '@slayzone/task-browser/shared'
import type { TaskDetailData } from './taskDetailCache'

// --- Module mocks (must be before component import) ---

vi.mock('@slayzone/terminal', () => ({
  usePty: () => ({
    resetTaskState: vi.fn(),
    subscribeSessionDetected: () => vi.fn(),
    subscribeDevServer: () => vi.fn()
  }),
  useAgents: () => ({ modes: [] }),
  useLoopMode: () => ({
    status: 'idle',
    iteration: 0,
    startLoop: vi.fn(),
    pauseLoop: vi.fn(),
    resumeLoop: vi.fn(),
    stopLoop: vi.fn()
  }),
  markSkipCache: vi.fn(),
  getVisibleModes: () => [],
  getModeLabel: () => '',
  groupAgents: () => ({ builtin: [], custom: [] }),
  stripAnsi: (s: string) => s,
  serializeTerminalHistory: () => '',
  LoopModeBanner: () => null,
  LoopModeDialog: () => null,
  isLoopActive: () => false,
  useSlayNudge: () => ({ showBanner: false, dismiss: vi.fn(), recheck: vi.fn() }),
  useSessionStateRaw: () => null,
  useSessionBackgroundWork: () => undefined,
  useSessionWaiting: () => undefined
}))

vi.mock('@slayzone/tabs-state', () => ({
  // The page checks open tabs for temporary agents and reads the header layout.
  useTabStore: (
    selector: (s: {
      tabs: Array<{ type: string; taskId?: string }>
      taskHeaderPanelMode: string
      taskHeaderPanelAlign: string
      taskHeaderTitleAlign: string
    }) => unknown
  ) =>
    selector({
      tabs: [],
      taskHeaderPanelMode: 'tabs',
      taskHeaderPanelAlign: 'right',
      taskHeaderTitleAlign: 'left'
    })
}))

vi.mock('@slayzone/dialogs', () => ({
  useDialogStore: Object.assign(() => ({}), {
    getState: () => ({ openSearch: vi.fn() })
  })
}))

vi.mock('@slayzone/ui', async (importOriginal) => {
  // Every stub collapses to its children, so children is the only prop that matters.
  const Stub = (props: { children?: ReactNode }) => props.children ?? null
  const StubTrigger = (props: { children?: ReactNode }) => props.children ?? null
  return {
    // Real module underneath, so exports the page gains later (hooks, helpers)
    // don't break this suite; only the UI primitives below are stubbed.
    ...(await importOriginal<typeof import('@slayzone/ui')>()),
    useTheme: () => ({ editorThemeId: 'default', contentVariant: 'dark' }),
    Button: Stub,
    IconButton: Stub,
    PanelToggle: () => null,
    DevServerToast: () => null,
    Collapsible: Stub,
    CollapsibleTrigger: StubTrigger,
    CollapsibleContent: Stub,
    DropdownMenu: Stub,
    DropdownMenuContent: Stub,
    DropdownMenuItem: Stub,
    DropdownMenuSeparator: () => null,
    DropdownMenuTrigger: StubTrigger,
    DropdownMenuLabel: Stub,
    DropdownMenuSub: Stub,
    DropdownMenuSubContent: Stub,
    DropdownMenuSubTrigger: StubTrigger,
    // The ⋮ menu's task actions render through the kit (built from the real parts).
    dropdownMenuKit: {
      Item: Stub,
      CheckboxItem: Stub,
      RadioGroup: Stub,
      RadioItem: Stub,
      Label: Stub,
      Separator: () => null,
      Sub: Stub,
      SubTrigger: StubTrigger,
      SubContent: Stub
    },
    Select: Stub,
    SelectContent: Stub,
    SelectItem: Stub,
    SelectSeparator: () => null,
    SelectTrigger: StubTrigger,
    SelectValue: Stub,
    Input: (props: ComponentProps<'input'>) => <input {...props} />,
    ContextMenu: Stub,
    ContextMenuContent: Stub,
    ContextMenuItem: Stub,
    ContextMenuSeparator: () => null,
    ContextMenuSub: Stub,
    ContextMenuSubContent: Stub,
    ContextMenuSubTrigger: StubTrigger,
    ContextMenuTrigger: StubTrigger,
    ContextMenuRadioGroup: Stub,
    ContextMenuRadioItem: Stub,
    AlertDialog: Stub,
    AlertDialogAction: Stub,
    AlertDialogCancel: Stub,
    AlertDialogContent: Stub,
    AlertDialogDescription: Stub,
    AlertDialogFooter: Stub,
    AlertDialogHeader: Stub,
    AlertDialogTitle: Stub,
    Dialog: Stub,
    DialogContent: Stub,
    DialogHeader: Stub,
    DialogTitle: Stub,
    Tooltip: Stub,
    TooltipTrigger: StubTrigger,
    TooltipContent: Stub,
    Popover: Stub,
    PopoverContent: Stub,
    PopoverTrigger: StubTrigger,
    buildStatusOptions: () => [],
    cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
    getColumnStatusStyle: () => null,
    projectColorBg: () => undefined,
    useAppearance: () => ({
      colorTintsEnabled: false,
      notesFontFamily: 'monospace',
      notesReadability: 'normal',
      notesWidth: 'narrow',
      notesCheckedHighlight: false,
      notesShowToolbar: false,
      notesSpellcheck: false
    }),
    // matchesShortcut + useShortcutStore stay REAL (from the spread original): the
    // panel-shortcut tests below drive the page's keydown handler end to end.
    useShortcutDisplay: () => null,
    useStableCallback: <T,>(fn: T) => fn,
    withModalGuard: <T,>(fn: T) => fn,
    getThemeEditorColors: () => ({})
  }
})

const projectRootMock = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('@slayzone/projects-contracts', () => ({
  getDefaultStatus: () => 'todo',
  getDoneStatus: () => 'done',
  isTerminalStatus: () => false,
  isCompletedStatus: () => false,
  resolveRepoPath: () => ({ path: null, detected: false }),
  taskProjectRoot: () => projectRootMock.value,
  placementOn: () => null,
  workComputerId: () => null,
  parseEstimateScale: () => null,
  estimateOptions: () => [],
  formatEstimate: () => '',
  getFirstCompletedStatus: () => 'done'
}))

// The real contracts (the panel layout model is pure) with a few fixed values.
vi.mock('@slayzone/task-contracts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/task-contracts')>()),
  BUILTIN_PANEL_IDS: ['terminal', 'browser', 'diff', 'settings', 'editor', 'processes'],
  getProviderConversationId: () => null,
  getProviderFlags: () => '',
  setProviderConversationId: vi.fn(),
  setProviderFlags: vi.fn(),
  clearAllConversationIds: vi.fn(),
  normalizeDescription: (d: string | null | undefined) => d ?? '',
  stripMarkdown: (s: string) => s,
  priorityOptions: [{ value: 3, label: 'Medium' }],
  TASK_CARD_OMITTED_FIELDS: new Set(['description', 'provider_config']),
  CARD_BOARD_INPUT: { rows: 'card' },
  isFullTaskRow: () => true
}))

// The real module (pure contracts) with a few fixed values: a hand-listed mock
// broke each time the page imported one more helper from it.
vi.mock('@slayzone/terminal-contracts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/terminal-contracts')>()),
  DEV_SERVER_URL_PATTERN: /localhost/,
  SESSION_ID_COMMANDS: {},
  SESSION_ID_UNAVAILABLE: 'unavailable'
}))

vi.mock('@slayzone/editor', () => ({ RichTextEditor: () => null }))
// Counts mounts: the terminal must never be unmounted/remounted by a task update (B2).
const terminalMounts = vi.hoisted(() => ({ count: 0 }))
vi.mock('@slayzone/task-terminals', () => ({
  TerminalContainer: React.forwardRef(function TerminalStub() {
    React.useEffect(() => {
      terminalMounts.count++
    }, [])
    return <div data-testid="terminal" />
  }),
  AgentHeaderSlotContext: React.createContext(undefined),
  useTaskTerminalRows: () => undefined,
  useTerminalTabDeletion: () => {},
  useTerminalTabFocusRequest: () => {},
  useTerminalGroupsApi: () => ({
    createGroup: vi.fn(),
    tabsOf: vi.fn(async () => []),
    anyLive: vi.fn(async () => false),
    closeGroups: vi.fn(async () => undefined)
  }),
  // The page provides the chat's artifact host and its move state.
  ChatArtifactHostContext: React.createContext(null),
  ChatTaskMoveContext: React.createContext(null)
}))
// The task's paths as its computer answers them (per test). The page's own
// first-load gate (useHeldTaskPath) stays real.
const pathMock = vi.hoisted(() => ({
  view: { state: 'ok', worktreePath: null, baseDir: null } as Record<string, unknown>
}))
vi.mock('./useTaskPath', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useTaskPath')>()),
  useTaskPath: () => pathMock.view,
  useTaskPathLocation: (view: { state: string }) =>
    view.state === 'offline' ? 'on Remote Mac' : null
}))
vi.mock('@slayzone/task-browser', () => ({
  BrowserPanel: React.forwardRef<HTMLDivElement, { tabs: BrowserTabsState }>(function BrowserStub(
    { tabs },
    ref
  ) {
    return (
      <div ref={ref} data-testid="browser-tabs">
        {tabs.tabs.map((tab) => tab.url).join(',')}
      </div>
    )
  }),
  registerBrowserTaskSource: () => {}
}))
vi.mock('@slayzone/task-browser/shared', () => ({}))
vi.mock('@slayzone/file-editor/client', () => ({ FileEditorView: React.forwardRef(() => null) }))
vi.mock('@slayzone/file-editor/shared', () => ({}))
vi.mock('@slayzone/telemetry/client', () => {
  const tracker = {
    track: vi.fn(),
    trackTask: vi.fn(),
    trackProject: vi.fn(),
    trackShortcut: vi.fn()
  }
  return { useTrack: () => tracker }
})
vi.mock('./DescriptionDialog', () => ({ DescriptionDialog: () => null }))
vi.mock('./DeleteTaskDialog', () => ({ DeleteTaskDialog: () => null }))
vi.mock('./TaskMetadataSidebar', () => ({
  TaskMetadataSidebar: () => null
}))
vi.mock('./WebPanelView', () => ({ WebPanelView: () => null }))
vi.mock('./ResizeHandle', () => ({ ResizeHandle: () => null }))
vi.mock('./ProcessesPanel', () => ({ ProcessesPanel: () => null }))
vi.mock('./TaskSettingsPanel', () => ({ TaskSettingsPanel: () => null }))
// The ⋮ menu asks whether a shell hosts Slay Mode; none here.
vi.mock('./slay-mode/slayModeStore', () => ({ useSlayMode: () => false }))
// Whether the task is in Needs you (its header's Back to Todo): reads the hub's rules; not here.
vi.mock('./needs-you/useTaskInNeedsYou', () => ({ useTaskInNeedsYou: () => false }))

vi.mock('./useSubTasks', () => ({
  useSubTasks: () => ({
    subTasks: [],
    createSubTask: vi.fn(),
    updateSubTask: vi.fn(),
    deleteSubTask: vi.fn(),
    handleDragEnd: vi.fn()
  })
}))

vi.mock('./useTaskTagIds', () => ({
  useTaskTagIds: () => ({ tagIds: [], setTagIds: vi.fn() })
}))

// The real resolver (pure): the layout strip resolves through it.
vi.mock('./usePanelSizes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./usePanelSizes')>()),
  usePanelSizes: () => [{}, vi.fn(), vi.fn(), vi.fn(), vi.fn()]
}))

// Per-test web panels. One array instance, mutated in place, so the page's
// `enabledWebPanels` dep stays referentially stable across renders.
const panelConfigMock = vi.hoisted(() => ({
  enabledWebPanels: [] as { id: string; name: string; baseUrl: string; shortcut?: string }[]
}))

vi.mock('./usePanelConfig', () => ({
  usePanelConfig: () => ({
    // Like the real store: every configured web panel has a place in the order.
    config: { order: [], webPanels: panelConfigMock.enabledWebPanels },
    updateConfig: vi.fn().mockResolvedValue(undefined),
    enabledWebPanels: panelConfigMock.enabledWebPanels,
    isBuiltinEnabled: () => true,
    getOrderedTaskIds: () => []
  })
}))

// The task_layouts store reads the settings client; the page only needs its value.
vi.mock('./layouts/useTaskLayouts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./layouts/useTaskLayouts')>()
  const { defaultTaskLayoutsSetting } = await import('@slayzone/task-contracts')
  const value = { setting: defaultTaskLayoutsSetting(), loaded: true, update: vi.fn() }
  return { ...real, useTaskLayouts: () => value }
})

// useDevServerDetection reads the pty buffer as a string (`buf.match(...)`). The
// transport proxy resolves every call to [] (universal-safe for list consumers),
// which is truthy and trips its `.match` — irrelevant to this render test, so stub
// it. Stable singleton return so its refs don't churn dep arrays.
vi.mock('./task-detail/useDevServerDetection', () => {
  const value = {
    detectedDevUrl: null,
    setDetectedDevUrl: vi.fn(),
    browserOpenRef: { current: false },
    devServerAutoOpenCallbackRef: { current: null },
    devUrlToastDismissedRef: { current: false }
  }
  return { useDevServerDetection: () => value }
})

// tRPC transport — the page (+ nested usePanelOwnership) reads useTRPC /
// useTRPCClient / useSubscription. The test only asserts which header renders, so
// a deep proxy is enough: any `.x.y.query()/.mutate()` resolves to [] (safe for
// .map/.find/.includes + property reads), and `.queryOptions()/.mutationOptions()/
// .subscriptionOptions()` return harmlessly (consumed only by mocked react-query /
// useSubscription).
// The domain's typed view (`./trpc`) re-exports the runtime; point it at this mock.
vi.mock('./trpc', async () => await import('@slayzone/transport/client'))
const siblingBrowserQuery = vi.hoisted(() =>
  vi.fn(async (): Promise<{ url: string | null }> => ({ url: null }))
)
vi.mock('@slayzone/transport/client', () => {
  // Single self-referential proxy: every property access returns the SAME proxy
  // and every call resolves to []. Stability is load-bearing — returning a fresh
  // proxy per hook call makes `trpcClient` unstable, re-firing every effect that
  // deps on it (`[trpcClient]`) → setState → re-render → infinite loop.
  // Self-referential shape: every property access yields the same proxy, and
  // calling at any depth resolves to [].
  type DeepProxy = (() => Promise<unknown[]>) & { [key: string]: DeepProxy }
  const handler: ProxyHandler<DeepProxy> = {
    get: (_t, prop) =>
      prop === 'then'
        ? undefined
        : prop === 'getSiblingBrowserUrl'
          ? { query: siblingBrowserQuery }
          : proxy,
    apply: () => Promise.resolve([])
  }
  const proxy = new Proxy((() => Promise.resolve([])) as unknown as DeepProxy, handler)
  return {
    useTRPC: () => proxy,
    useTRPCClient: () => proxy,
    // Domain views (`typedTrpc<…>()`, e.g. file-editor's WorkspaceDirPicker) get the same proxy.
    typedTrpc: () => ({
      useTRPC: () => proxy,
      useTRPCClient: () => proxy,
      useClientForTask: () => proxy
    }),
    useClientForTask: () => proxy,
    // The hub's optional features: not known yet (none offered).
    useHubHasFeature: () => undefined,
    getClientForHub: () => proxy,
    getHubIdForTask: () => undefined,
    useHubId: () => null,
    useFederationOrNull: () => null,
    useHubRegistryStore: (sel: (s: { hubs: unknown[]; defaultHubId: string }) => unknown) =>
      sel({ hubs: [], defaultHubId: 'local' }),
    // Hub ownership unknown: the ⋮ menu's Move to lists every project.
    useHubOwnershipStore: (
      sel: (s: { hubIdByTask: Map<string, string>; hubIdByProject: Map<string, string> }) => unknown
    ) => sel({ hubIdByTask: new Map(), hubIdByProject: new Map() }),
    useSubscription: () => undefined,
    // This device's client host (menu events, labs): inert here.
    useClientHostEvent: () => undefined,
    useClientSettings: () => null,
    hubAllows: async () => false
  }
})

// Hooks stubbed; pure helpers (hashKey, QueryClient, …) stay real — modules the page
// imports call them at module scope.
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  // Stable singletons — fresh objects per render would churn dep arrays and loop.
  const mutation = {
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
    reset: vi.fn()
  }
  const query = {
    data: undefined,
    isLoading: false,
    isPending: false,
    error: null,
    refetch: vi.fn()
  }
  const queryClient = {
    invalidateQueries: vi.fn(),
    fetchQuery: vi.fn(),
    setQueryData: vi.fn(),
    getQueryData: vi.fn()
  }
  return {
    ...actual,
    useMutation: () => mutation,
    useQuery: () => query,
    useQueryClient: () => queryClient
  }
})

// --- Import component after mocks ---
import { TaskDetailPage } from './TaskDetailPage'
import { registerTaskPanels } from './panels/registry'
import { registerArtifactUploader } from '@slayzone/editor/hooks'
import { detectPlatform } from '@slayzone/ui'

// The app injects the artifacts + git panels, their data hooks and the external
// sync card; stub them.
// Stable singleton returns so their values don't churn dep arrays.
const NO_ARTIFACTS = { artifacts: [], shownArtifacts: [] }
const NO_REPOS = { repos: [], settled: true }
const NO_DETECTED_REPOS: never[] = []
registerTaskPanels({
  ArtifactsPanel: React.forwardRef(() => null),
  UnifiedGitPanel: React.forwardRef(() => null),
  useArtifacts: () => NO_ARTIFACTS,
  useProjectRepos: () => NO_REPOS,
  useDetectedRepos: () => NO_DETECTED_REPOS,
  ExternalSyncCard: () => null,
  ChatArtifactCard: () => null,
  TaskPrChip: () => null
})
// The app injects the editor's artifact uploader (image paste/drop); stub it.
const NO_UPLOADER = {
  getOrCreateFolder: async () => null,
  uploadBlob: async () => null,
  getFilePath: async () => null
}
registerArtifactUploader(() => NO_UPLOADER)

// --- Test helpers ---

function makeTaskDetailData(overrides: Partial<TaskDetailData> = {}): TaskDetailData {
  return {
    task: {
      id: 'sub-1',
      project_id: 'proj-1',
      parent_id: 'parent-1',
      title: 'My Subtask',
      description: null,
      description_format: 'markdown',
      status: 'todo',
      priority: 3,
      agent_id: 'claude-code',
      panel_visibility: null,
      browser_tabs: null,
      web_panel_urls: null,
      editor_open_files: null,
      provider_config: {},
      is_temporary: false,
      has_worktree: false,
      has_base_dir: false,
      loop_config: null,
      dangerously_skip_permissions: false,
      assignee: null,
      due_date: null,
      repo_name: null,
      pr_url: null,
      linear_url: null,
      snoozed_until: null,
      merge_context: null,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
      archived_at: null,
      deleted_at: null
      // Both literals carry only the columns the header render path reads, so
      // they go through `unknown` rather than claiming to be complete rows.
    } as unknown as TaskDetailData['task'],
    project: {
      id: 'proj-1',
      name: 'Test Project',
      path: '/tmp/test'
    } as unknown as TaskDetailData['project'],
    tags: [],
    taskTagIds: [],
    subTasks: [],
    parentTask: null,
    projectPathMissing: false,
    panelVisibility: {
      terminal: true,
      browser: false,
      diff: false,
      settings: true,
      editor: false,
      artifacts: false,
      processes: false
    },
    panelSizes: {},
    browserTabs: {
      tabs: [{ id: 'default', url: 'about:blank', title: 'New Tab' }],
      activeTabId: 'default'
    },
    ...overrides
  }
}

const requiredProps = {
  taskId: 'sub-1',
  onBack: vi.fn(),
  onTaskUpdated: vi.fn(),
  onCloseTab: vi.fn()
}

// --- Globals missing in jsdom ---
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

afterEach(cleanup)

// --- Tests ---

it('paints cold task details before the inherited browser URL and opens that URL directly', async () => {
  const { promise, resolve } = Promise.withResolvers<{ url: string }>()
  siblingBrowserQuery.mockImplementationOnce(() => promise)
  const data = makeTaskDetailData({ browserTabs: undefined })
  data.panelVisibility.browser = true

  render(
    <TaskDetailPage {...requiredProps} task={data.task} project={data.project} initialData={data} />
  )
  expect(screen.getByRole('textbox', { name: 'Task title' })).toHaveProperty(
    'value',
    data.task.title
  )
  expect((await screen.findByTestId('browser-tabs')).textContent).toBe('')
  await act(async () => resolve({ url: 'https://example.test/task' }))
  expect(screen.getByTestId('browser-tabs').textContent).toBe('https://example.test/task')
})

describe('TaskDetailPage — subtask race condition', () => {
  it('shows "Task not found" when both task and initialData are null', () => {
    render(<TaskDetailPage {...requiredProps} task={null} project={null} initialData={null} />)
    expect(screen.getByText('Task not found')).toBeDefined()
  })

  it('renders task from initialData when props.task is null (subtask race)', () => {
    // This reproduces the race condition: global state (task prop) hasn't loaded
    // the subtask yet, but the suspense cache (initialData) has it.
    const data = makeTaskDetailData()

    render(<TaskDetailPage {...requiredProps} task={null} project={null} initialData={data} />)

    // BUG: current code checks only props.task, ignoring initialData.task
    expect(screen.queryByText('Task not found')).toBeNull()
    expect(screen.getByText('My Subtask')).toBeDefined()
  })
})

describe('TaskDetailPage — a temporary task becomes real when you name it', () => {
  function renderTemporary(onConvertTask: ComponentProps<typeof TaskDetailPage>['onConvertTask']) {
    const data = makeTaskDetailData()
    render(
      <TaskDetailPage
        {...requiredProps}
        isActive
        task={null}
        project={null}
        onConvertTask={onConvertTask}
        initialData={{
          ...data,
          task: { ...data.task, title: 'Temporary 29', is_temporary: true, parent_id: null }
        }}
      />
    )
    return screen.getByDisplayValue('Temporary 29') as HTMLInputElement
  }

  it('the first keystroke keeps it, with what was typed as its title', () => {
    const onConvertTask = vi.fn(async () => undefined)
    const title = renderTemporary(onConvertTask)
    fireEvent.click(title)
    fireEvent.change(title, { target: { value: 'F' } })
    expect(onConvertTask).toHaveBeenCalledTimes(1)
    expect(onConvertTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'sub-1' }), 'F')
  })

  it('later keystrokes while it is being kept do not keep it again', () => {
    const onConvertTask = vi.fn(() => new Promise<undefined>(() => {}))
    const title = renderTemporary(onConvertTask)
    fireEvent.click(title)
    fireEvent.change(title, { target: { value: 'F' } })
    fireEvent.change(title, { target: { value: 'Fi' } })
    expect(onConvertTask).toHaveBeenCalledTimes(1)
  })
})

describe('TaskDetailPage — web panel shortcut', () => {
  // A web panel stores only its letter; the tab label shows it as mod+letter
  // (⌘L on macOS, CtrlL elsewhere). Real matchesShortcut, so `mod` resolves for
  // the platform running the suite: Cmd on macOS, Ctrl elsewhere.
  const isMac = detectPlatform() === 'mac'
  const primary = isMac ? { metaKey: true } : { ctrlKey: true }
  const otherMod = isMac ? { ctrlKey: true } : { metaKey: true }
  const panelSelector = '[data-panel-id="web:test"]'

  afterEach(() => {
    panelConfigMock.enabledWebPanels.length = 0
  })

  function renderWithWebPanel(): HTMLInputElement {
    panelConfigMock.enabledWebPanels.push({
      id: 'web:test',
      name: 'TestPanel',
      baseUrl: 'https://example.com',
      shortcut: 'l'
    })
    render(
      <TaskDetailPage
        {...requiredProps}
        isActive
        task={null}
        project={null}
        initialData={makeTaskDetailData()}
      />
    )
    expect(document.querySelector(panelSelector)).toBeNull()
    return screen.getByDisplayValue('My Subtask') as HTMLInputElement
  }

  it('primary modifier + letter toggles the panel on and off', () => {
    const title = renderWithWebPanel()
    fireEvent.keyDown(title, { key: 'l', code: 'KeyL', ...primary })
    expect(document.querySelector(panelSelector)).not.toBeNull()
    fireEvent.keyDown(title, { key: 'l', code: 'KeyL', ...primary })
    expect(document.querySelector(panelSelector)).toBeNull()
  })

  it('typing the bare letter in an input does not toggle the panel', () => {
    const title = renderWithWebPanel()
    fireEvent.keyDown(title, { key: 'l', code: 'KeyL' })
    expect(document.querySelector(panelSelector)).toBeNull()
  })

  it('the bare letter with nothing focused does not toggle the panel', () => {
    renderWithWebPanel()
    fireEvent.keyDown(document.body, { key: 'l', code: 'KeyL' })
    expect(document.querySelector(panelSelector)).toBeNull()
  })

  // One combo per case: a toggle is its own inverse, so two misfires in one test
  // would cancel out and pass.
  it.each([
    ['the other modifier (Ctrl on macOS, Win/Super elsewhere)', { key: 'l', ...otherMod }],
    // e.key stays 'l' with Alt off macOS (on macOS it composes, e.g. '¬').
    ['Alt', { key: 'l', altKey: true }],
    ['Shift', { key: 'L', shiftKey: true }],
    // macOS Chromium reports the unshifted letter while Cmd is held.
    ['primary + Shift', { key: isMac ? 'l' : 'L', shiftKey: true, ...primary }]
  ])('the letter with %s does not toggle the panel', (_label, init) => {
    const title = renderWithWebPanel()
    fireEvent.keyDown(title, { code: 'KeyL', ...init })
    expect(document.querySelector(panelSelector)).toBeNull()
  })
})

describe('TaskDetailPage — the terminal survives task updates (B2)', () => {
  afterEach(() => {
    terminalMounts.count = 0
    projectRootMock.value = null
    pathMock.view = { state: 'ok', worktreePath: null, baseDir: null }
  })

  it('a worktree task: status / title / version updates and a transient offline re-read never remount it', () => {
    const data = makeTaskDetailData()
    const wt = { ...data.task, has_worktree: true } as typeof data.task
    pathMock.view = { state: 'ok', worktreePath: '/wt', baseDir: null }
    const page = (task: typeof wt) => (
      <TaskDetailPage {...requiredProps} isActive task={task} project={null} initialData={data} />
    )
    const r = render(page(wt))
    expect(screen.getByTestId('terminal')).toBeDefined()
    expect(terminalMounts.count).toBe(1)
    const node = screen.getByTestId('terminal')

    r.rerender(page({ ...wt, status: 'done', title: 'Renamed', updated_at: '2026-11-10 10:00:05' }))
    // A window-focus refetch that came back while its computer was briefly away.
    pathMock.view = { state: 'offline', computerId: 'pc' }
    r.rerender(page({ ...wt, status: 'in_progress', updated_at: '2026-11-10 10:00:06' }))
    // A re-read in flight (a path-change reset of an unrelated field's event).
    pathMock.view = { state: 'loading' }
    r.rerender(page({ ...wt, updated_at: '2026-11-10 10:00:07' }))

    expect(screen.queryByText(/connect it to start/)).toBeNull()
    expect(screen.queryByRole('status', { name: 'Loading the task folder' })).toBeNull()
    expect(screen.getByTestId('terminal')).toBe(node)
    expect(terminalMounts.count).toBe(1)
  })

  it("the FIRST load still gates it: no terminal before the task's folder is known", () => {
    const data = makeTaskDetailData()
    const wt = { ...data.task, has_worktree: true } as typeof data.task
    pathMock.view = { state: 'offline', computerId: 'pc' }
    render(
      <TaskDetailPage {...requiredProps} isActive task={wt} project={null} initialData={data} />
    )
    expect(screen.queryByTestId('terminal')).toBeNull()
    expect(screen.getByText(/on Remote Mac — connect it to start/)).toBeDefined()
  })

  it('its computer is connected but has not answered: waiting, never "connect it"', () => {
    const data = makeTaskDetailData()
    const wt = { ...data.task, has_worktree: true } as typeof data.task
    pathMock.view = { state: 'offline', computerId: 'pc', unanswered: true }
    render(
      <TaskDetailPage {...requiredProps} isActive task={wt} project={null} initialData={data} />
    )
    expect(screen.queryByTestId('terminal')).toBeNull()
    expect(screen.getByText(/on Remote Mac — waiting for it to answer/)).toBeDefined()
    expect(screen.queryByText(/connect it/)).toBeNull()
  })

  it('S7: its computer holds no folder for it: "not found", never a terminal in the project folder', () => {
    const data = makeTaskDetailData()
    const wt = { ...data.task, has_worktree: true } as typeof data.task
    pathMock.view = { state: 'ok', worktreePath: null, baseDir: null }
    projectRootMock.value = '/project'
    render(
      <TaskDetailPage {...requiredProps} isActive task={wt} project={null} initialData={data} />
    )
    expect(screen.queryByTestId('terminal')).toBeNull()
    expect(screen.getAllByText(/folder was not found on its computer/).length).toBeGreaterThan(0)
  })
})

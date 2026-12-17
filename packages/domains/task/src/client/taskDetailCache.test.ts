import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Minimal Task factory — only fields fetchTaskDetail uses
function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    project_id: 'proj-1',
    parent_id: null,
    title: 'Test task',
    description: null,
    status: 'todo',
    priority: 3,
    agent_id: 'claude-code',
    panel_visibility: null,
    browser_tabs: null,
    is_temporary: false,
    ...overrides
  }
}

function makeProject(overrides: Record<string, unknown> = {}) {
  // Its folder on its computer (`c1`), which is the computer the task resolves to.
  return {
    id: 'proj-1',
    name: 'Test',
    color: '#000',
    placements: [{ computer_id: 'c1', path: '/tmp/test', status: 'ready' }],
    resolved_computer_id: 'c1',
    ...overrides
  }
}

function makeTag(overrides: Record<string, unknown> = {}) {
  return { id: 'tag-1', name: 'bug', color: '#f00', ...overrides }
}

// tRPC client mock — taskDetailCache now reads the module-scope vanilla client
// via getTrpcClient() instead of window.api.*. The mock mirrors the tanstack
// client shape: nested router → procedure → { query }.
const trpcClientMock = {
  task: {
    get: { query: vi.fn() },
    getSubTasks: { query: vi.fn() },
    getAll: { query: vi.fn() },
    getByProject: { query: vi.fn() },
    getSiblingBrowserUrl: { query: vi.fn() }
  },
  tags: {
    list: { query: vi.fn() },
    getForTask: { query: vi.fn() }
  },
  projects: {
    list: { query: vi.fn() }
  },
  app: {
    files: { pathExists: { query: vi.fn() } }
  },
  // The project-path probe routes to the machine that owns the workspace, not to
  // whichever hub answered the rest of the load. `reachable` is what separates
  // "the computer says it is gone" from "we could not ask" — only the first may
  // set `projectPathMissing`.
  workspace: { pathExists: { query: vi.fn() } }
}

// Second hub's client — a distinct mock so a hub-routed fetch is observable.
const remoteHubClientMock = {
  task: {
    openDetails: { query: vi.fn() },
    get: { query: vi.fn() },
    getSubTasks: { query: vi.fn() },
    getAll: { query: vi.fn() },
    getByProject: { query: vi.fn() },
    getSiblingBrowserUrl: { query: vi.fn() }
  },
  tags: { list: { query: vi.fn() }, getForTask: { query: vi.fn() } },
  projects: { list: { query: vi.fn() } },
  app: { files: { pathExists: { query: vi.fn() } } },
  workspace: { pathExists: { query: vi.fn() } }
}

// The domain's typed view (`./trpc`) re-exports the runtime; point it at this mock.
vi.mock('./trpc', async () => await import('@slayzone/transport/client'))
vi.mock('@slayzone/transport/client', () => ({
  // No open primed anything here: every read goes to the hub.
  readPrimedOr: (_c: object, _p: string, _i: unknown, read: () => Promise<unknown>) => read(),
  hubHasFeature: vi.fn(async () => false),
  getTrpcClient: () => trpcClientMock,
  getHubClient: (id: string) =>
    id === 'remote-b' ? { id, url: '', client: remoteHubClientMock, wsClient: {} } : null
}))

const {
  fetchTaskDetail,
  buildTaskDetailSnapshot,
  isTaskDetailTimeoutError,
  TASK_DETAIL_FETCH_TIMEOUT_MS,
  loadSiblingBrowserTabs
} = await import('./taskDetailCache')
const { hubHasFeature } = await import('@slayzone/transport/client')

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(hubHasFeature).mockResolvedValue(false)
  trpcClientMock.task.get.query.mockResolvedValue(makeTask())
  trpcClientMock.task.getSubTasks.query.mockResolvedValue([])
  trpcClientMock.task.getAll.query.mockResolvedValue([])
  trpcClientMock.task.getByProject.query.mockResolvedValue([])
  trpcClientMock.task.getSiblingBrowserUrl.query.mockResolvedValue({ url: null })
  remoteHubClientMock.task.getSiblingBrowserUrl.query.mockResolvedValue({ url: null })
  trpcClientMock.tags.list.query.mockResolvedValue([makeTag()])
  trpcClientMock.tags.getForTask.query.mockResolvedValue([makeTag()])
  trpcClientMock.projects.list.query.mockResolvedValue([makeProject()])
  trpcClientMock.app.files.pathExists.query.mockResolvedValue(true)
  trpcClientMock.workspace.pathExists.query.mockResolvedValue({ exists: true, reachable: true })
  remoteHubClientMock.workspace.pathExists.query.mockResolvedValue({
    exists: true,
    reachable: true
  })
})

describe('fetchTaskDetail', () => {
  it('renders an unavailable task without querying its related resources', async () => {
    trpcClientMock.task.get.query.mockRejectedValue({ data: { code: 'NOT_FOUND' } })
    await expect(fetchTaskDetail('missing')).resolves.toBeNull()
    expect(trpcClientMock.tags.getForTask.query).not.toHaveBeenCalled()
    expect(trpcClientMock.task.getSubTasks.query).not.toHaveBeenCalled()
  })

  it('preserves unexpected task lookup failures', async () => {
    trpcClientMock.task.get.query.mockRejectedValue(new Error('hub unavailable'))
    await expect(fetchTaskDetail('task-1')).rejects.toThrow('hub unavailable')
  })

  it('keeps a task visible when its parent is inaccessible', async () => {
    trpcClientMock.task.get.query
      .mockResolvedValueOnce(makeTask({ parent_id: 'missing-parent' }))
      .mockRejectedValueOnce({ data: { code: 'NOT_FOUND' } })
    const result = await fetchTaskDetail('task-1')
    expect(result!.task.id).toBe('task-1')
    expect(result!.parentTask).toBeNull()
  })

  it('returns null when task not found', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(null)
    const result = await fetchTaskDetail('missing')
    expect(result).toBeNull()
  })

  it('resolves project by task.project_id', async () => {
    const proj = makeProject({ id: 'proj-2', name: 'Other' })
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ project_id: 'proj-2' }))
    trpcClientMock.projects.list.query.mockResolvedValue([makeProject(), proj])

    const result = await fetchTaskDetail('task-1')
    expect(result!.project!.id).toBe('proj-2')
  })

  it('sets project to null when no matching project', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ project_id: 'nonexistent' }))
    trpcClientMock.projects.list.query.mockResolvedValue([makeProject()])

    const result = await fetchTaskDetail('task-1')
    expect(result!.project).toBeNull()
  })

  it('uses the recorded placement status without probing the workspace', async () => {
    trpcClientMock.projects.list.query.mockResolvedValue([
      makeProject({ placements: [{ computer_id: 'c1', path: '/tmp/test', status: 'missing' }] })
    ])
    const detail = await fetchTaskDetail('task-1')
    expect(detail?.projectPathMissing).toBe(true)
    expect(trpcClientMock.workspace.pathExists.query).not.toHaveBeenCalled()
  })

  it('uses task browser_tabs when present', async () => {
    const tabs = {
      tabs: [{ id: 't1', url: 'http://localhost:3000', title: 'Dev' }],
      activeTabId: 't1'
    }
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ browser_tabs: tabs }))

    const result = await fetchTaskDetail('task-1')
    expect(result!.browserTabs).toEqual(tabs)
    // Should NOT hit any fallback query
    expect(trpcClientMock.task.getAll.query).not.toHaveBeenCalled()
    expect(trpcClientMock.task.getByProject.query).not.toHaveBeenCalled()
  })

  it('falls back to the hub-computed sibling URL when browser_tabs is null', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ id: 'task-1', browser_tabs: null }))
    trpcClientMock.task.getSiblingBrowserUrl.query.mockResolvedValue({ url: 'http://example.com' })

    const result = await loadSiblingBrowserTabs(trpcClientMock as never, 'proj-1', 'task-1')
    expect(result.tabs[0].url).toBe('http://example.com')
    expect(trpcClientMock.task.getSiblingBrowserUrl.query).toHaveBeenCalledWith({
      projectId: 'proj-1',
      excludeTaskId: 'task-1'
    })
    // Never ships the whole project (≈1.5 MB per tab) to find one URL, and never
    // consults tasks outside the project — cross-project URL leak.
    expect(trpcClientMock.task.getByProject.query).not.toHaveBeenCalled()
    expect(trpcClientMock.task.getAll.query).not.toHaveBeenCalled()
  })

  it('scans same-project tasks on a hub that predates getSiblingBrowserUrl', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ id: 'task-1', browser_tabs: null }))
    trpcClientMock.task.getSiblingBrowserUrl.query.mockRejectedValue({
      data: { code: 'NOT_FOUND' }
    })
    trpcClientMock.task.getByProject.query.mockResolvedValue([
      makeTask({ id: 'task-1', browser_tabs: null }),
      makeTask({
        id: 'task-2',
        browser_tabs: {
          tabs: [{ id: 't', url: 'http://example.com', title: 'Ex' }],
          activeTabId: 't'
        }
      })
    ])

    const result = await loadSiblingBrowserTabs(trpcClientMock as never, 'proj-1', 'task-1')
    expect(result.tabs[0].url).toBe('http://example.com')
    expect(trpcClientMock.task.getByProject.query).toHaveBeenCalledWith({ projectId: 'proj-1' })
    expect(trpcClientMock.task.getAll.query).not.toHaveBeenCalled()
  })

  it('falls back to about:blank when no same-project tasks have URLs', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ browser_tabs: null }))

    const result = await loadSiblingBrowserTabs(trpcClientMock as never, 'proj-1', 'task-1')
    expect(result.tabs[0].url).toBe('about:blank')
    expect(trpcClientMock.task.getAll.query).not.toHaveBeenCalled()
  })

  it('merges panel_visibility with defaults', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(
      makeTask({ panel_visibility: { browser: true, editor: true } })
    )

    const result = await fetchTaskDetail('task-1')
    expect(result!.panelVisibility).toEqual({
      terminal: true,
      browser: true,
      diff: false,
      settings: true,
      editor: true,
      artifacts: false,
      processes: false
    })
  })

  it('disables settings panel for temporary tasks', async () => {
    trpcClientMock.task.get.query.mockResolvedValue(makeTask({ is_temporary: true }))

    const result = await fetchTaskDetail('task-1')
    expect(result!.panelVisibility.settings).toBe(false)
  })

  it('maps taskTagIds from tag objects', async () => {
    trpcClientMock.tags.getForTask.query.mockResolvedValue([
      makeTag({ id: 'tag-a' }),
      makeTag({ id: 'tag-b' })
    ])

    const result = await fetchTaskDetail('task-1')
    expect(result!.taskTagIds).toEqual(['tag-a', 'tag-b'])
  })

  it('routes to the DEFAULT hub client when no hubId is passed (byte-identical)', async () => {
    await fetchTaskDetail('task-1')
    expect(trpcClientMock.task.get.query).toHaveBeenCalledWith({ id: 'task-1' })
    expect(remoteHubClientMock.task.get.query).not.toHaveBeenCalled()
  })

  it('routes to the OWNING hub client when a hubId is passed (multi-hub)', async () => {
    remoteHubClientMock.task.get.query.mockResolvedValue(makeTask({ id: 'task-1' }))
    remoteHubClientMock.task.getSubTasks.query.mockResolvedValue([])
    remoteHubClientMock.tags.list.query.mockResolvedValue([])
    remoteHubClientMock.tags.getForTask.query.mockResolvedValue([])
    remoteHubClientMock.projects.list.query.mockResolvedValue([])

    await fetchTaskDetail('task-1', 'remote-b')
    // The remote hub's client served the fetch; the default client was untouched.
    expect(remoteHubClientMock.task.get.query).toHaveBeenCalledWith({ id: 'task-1' })
    expect(trpcClientMock.task.get.query).not.toHaveBeenCalled()
  })

  it('falls back to the default hub when the hubId is unknown', async () => {
    await fetchTaskDetail('task-1', 'ghost-hub')
    expect(trpcClientMock.task.get.query).toHaveBeenCalledWith({ id: 'task-1' })
  })
})

// A hung trpc call (server-side stall — DB lock, unresponsive routed computer,
// etc.) used to leave fetchTaskDetail's promise unsettled forever: the Suspense
// cache entry never became `settled`, so the task tab's `use()` call suspended
// forever and the TaskShell skeleton was shown permanently — with no error, no
// retry, nothing. This is what "task stuck in loading state" actually was.
describe('fetchTaskDetail — hang timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects instead of hanging forever when task.get never settles', async () => {
    trpcClientMock.task.get.query.mockReturnValue(new Promise(() => {}))

    const result = fetchTaskDetail('task-1')
    // A recognisable timeout: the task pane retries these on its own instead of
    // parking the tab on a dead-end error screen.
    const assertion = expect(result).rejects.toSatisfy(isTaskDetailTimeoutError)

    await vi.advanceTimersByTimeAsync(TASK_DETAIL_FETCH_TIMEOUT_MS)
    await assertion
  })

  it('loads remote task details in one 60 ms hub round trip with workspace and browser unanswered', async () => {
    vi.mocked(hubHasFeature).mockResolvedValue(true)
    const hub = remoteHubClientMock
    const task = makeTask({ parent_id: 'parent' })
    const parentTask = makeTask({ id: 'parent' })
    hub.task.openDetails.query.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                task,
                parentTask,
                project: makeProject(),
                tags: [makeTag()],
                taskTags: [makeTag()],
                subTasks: []
              }),
            60
          )
        )
    )
    hub.task.get.query.mockResolvedValue(task)
    hub.workspace.pathExists.query.mockReturnValue(new Promise(() => {}))
    hub.task.getSiblingBrowserUrl.query.mockReturnValue(new Promise(() => {}))

    const started = Date.now()
    const result = vi.fn()
    void fetchTaskDetail(task.id, 'remote-b').then(result)
    await vi.advanceTimersByTimeAsync(60)

    expect(result).toHaveBeenCalledWith(
      expect.objectContaining({ task, parentTask, projectPathMissing: false })
    )
    expect(Date.now() - started).toBe(60)
    expect(hub.task.openDetails.query).toHaveBeenCalledExactlyOnceWith({ id: task.id })
    expect(hub.task.get.query).not.toHaveBeenCalled()
    expect(hub.workspace.pathExists.query).not.toHaveBeenCalled()
    expect(hub.task.getSiblingBrowserUrl.query).not.toHaveBeenCalled()
  })

  it('other failures are not timeouts', () => {
    expect(isTaskDetailTimeoutError(new Error('hub unavailable'))).toBe(false)
    expect(isTaskDetailTimeoutError(null)).toBe(false)
  })

  it('an older hub also opens the task without waiting for workspace or browser reads', async () => {
    trpcClientMock.workspace.pathExists.query.mockReturnValue(new Promise(() => {}))
    trpcClientMock.task.getSiblingBrowserUrl.query.mockReturnValue(new Promise(() => {}))

    const result = fetchTaskDetail('task-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(await result).toMatchObject({ task: { id: 'task-1' }, projectPathMissing: false })
    expect(trpcClientMock.workspace.pathExists.query).not.toHaveBeenCalled()
    expect(trpcClientMock.task.getSiblingBrowserUrl.query).not.toHaveBeenCalled()
  })

  it('does not wait the full timeout when the fetch settles quickly', async () => {
    const result = await fetchTaskDetail('task-1')
    expect(result!.task.id).toBe('task-1')
  })
})

// The snapshot primes the same cache slot fetchTaskDetail fills, so for the same
// data the two must agree field for field — anything else renders a different
// page depending on how the tab was opened.
describe('buildTaskDetailSnapshot', () => {
  const browser = (url: string) => ({ tabs: [{ id: 't', url, title: url }], activeTabId: 't' })
  const parent = makeTask({ id: 'parent', title: 'Parent' })
  const task = makeTask({
    parent_id: 'parent',
    panel_visibility: { browser: true },
    panel_sizes: { terminal: 400 }
  })
  const sub = makeTask({ id: 'sub', parent_id: 'task-1' })
  const archivedSub = makeTask({ id: 'sub-arch', parent_id: 'task-1', archived_at: '2026-01-01' })
  const sibling = makeTask({ id: 'sibling', browser_tabs: browser('http://same.project') })
  const foreign = makeTask({
    id: 'foreign',
    project_id: 'proj-2',
    browser_tabs: browser('http://other.project')
  })
  const tags = [makeTag({ project_id: 'proj-1' }), makeTag({ id: 'tag-2', project_id: 'proj-2' })]

  it('matches fetchTaskDetail for the same data', async () => {
    trpcClientMock.task.get.query.mockImplementation(({ id }: { id: string }) =>
      Promise.resolve(id === 'parent' ? parent : task)
    )
    trpcClientMock.task.getSubTasks.query.mockResolvedValue([sub])
    trpcClientMock.task.getSiblingBrowserUrl.query.mockResolvedValue({ url: 'http://same.project' })
    trpcClientMock.tags.list.query.mockResolvedValue(tags)
    trpcClientMock.tags.getForTask.query.mockResolvedValue([tags[0]])

    const fetched = await fetchTaskDetail('task-1')
    const snapshot = buildTaskDetailSnapshot('task-1', {
      // Foreign-project task first: its URL must not leak into the fallback.
      tasks: [foreign, parent, task, sub, archivedSub, sibling] as never[],
      projects: [makeProject(), makeProject({ id: 'proj-2' })] as never[],
      tags: tags as never[],
      taskTagIds: ['tag-1'],
      projectPathMissing: false
    })

    const { taskTags: _fetchedOnly, browserTabs: pendingBrowser, ...comparable } = fetched!
    expect(snapshot).toMatchObject(comparable)
    expect(pendingBrowser).toBeUndefined()
    expect(snapshot?.browserTabs?.tabs[0].url).toBe('http://same.project')
  })

  it('returns null for a task the caller does not hold', () => {
    expect(
      buildTaskDetailSnapshot('missing', {
        tasks: [],
        projects: [],
        tags: [],
        taskTagIds: [],
        projectPathMissing: false
      })
    ).toBeNull()
  })
})

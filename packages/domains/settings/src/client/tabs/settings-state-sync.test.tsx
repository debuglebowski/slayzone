// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * Pins how the settings tabs mirror their react-query data into local, user-editable
 * state: what the controls show once a query resolves, that local edits survive
 * unrelated re-renders, and that a NEW query result re-seeds the controls.
 */

/** Query results by procedure path; a function gets the query input. */
let results: Record<string, unknown> = {}
let mutations: Array<{ path: string; input: unknown }> = []

function trpcProxy(): unknown {
  const build = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => {
        const name = path.join('.')
        if (key === 'queryOptions')
          return (input?: unknown, opts?: Record<string, unknown>) => ({
            queryKey: [name, input ?? null],
            queryFn: async () => {
              const r = results[name]
              if (r instanceof Error) throw r
              const v = typeof r === 'function' ? (r as (i: unknown) => unknown)(input) : r
              return v === undefined ? null : v
            },
            ...opts
          })
        if (key === 'mutationOptions')
          return (opts?: Record<string, unknown>) => ({
            mutationFn: async (input: unknown) => {
              mutations.push({ path: name, input })
              const r = results[`${name}#mutation`]
              return typeof r === 'function' ? (r as (i: unknown) => unknown)(input) : (r ?? null)
            },
            ...opts
          })
        if (key === 'queryFilter') return () => ({ queryKey: [name] })
        if (key === 'subscriptionOptions') return () => ({})
        return build([...path, String(key)])
      }
    })
  return build([])
}
const trpc = trpcProxy()

// The domain's typed view (`../trpc`) re-exports the runtime; point it at this mock.
vi.mock('../trpc', async () => await import('@slayzone/transport/client'))
// This device's client host (labs flags): a snapshot the test swaps, and the calls.
type Labs = { testsPanel: boolean; loopMode: boolean; slayMode: boolean }
let clientLabs: { labs: Labs } | null = null
const clientLabsListeners = new Set<() => void>()
const setClientLabs = (next: Labs): void => {
  clientLabs = { labs: next }
  for (const l of clientLabsListeners) l()
}
let clientHostCalls: unknown[][] = []
vi.mock('@slayzone/transport/client', () => ({
  // Diagnostics → Hub connections: no hub socket closed in this test.
  hubSocketCloses: () => [],
  subscribeHubSocketCloses: () => () => undefined,
  // Diagnostics → Hub calls: no hub called in this test.
  hubCallStats: () => [],
  resetHubCallStats: () => undefined,
  useHubRegistryStore: (select: (s: { hubs: [] }) => unknown) => select({ hubs: [] }),
  useTRPC: () => trpc,
  useTRPCClient: () => ({}),
  useSubscription: () => undefined,
  hubAllows: async () => true,
  useClientSettings: () =>
    React.useSyncExternalStore(
      (cb) => {
        clientLabsListeners.add(cb)
        return () => clientLabsListeners.delete(cb)
      },
      () => clientLabs
    ),
  getClientHost: () => ({
    call: async (...args: unknown[]) => {
      clientHostCalls.push(args)
    }
  })
}))

type Kids = { children?: React.ReactNode }
vi.mock('@slayzone/ui', async (importOriginal) => {
  // Real defaults, so a new appearance setting never needs this mock touched.
  const { appearanceDefaults } = await importOriginal<typeof import('@slayzone/ui')>()
  const Pass = ({ children }: Kids) => <>{children}</>
  const Div = ({ children }: Kids) => <div>{children}</div>
  return {
    appearanceDefaults,
    cn: (...xs: unknown[]) => xs.filter(Boolean).join(' '),
    // The Direct link card's poll: inert here.
    useVisibleInterval: () => undefined,
    Button: ({ children, variant: _v, size: _s, ...props }: Record<string, unknown> & Kids) => (
      <button {...(props as React.ComponentProps<'button'>)}>{children}</button>
    ),
    Input: (props: React.ComponentProps<'input'>) => <input {...props} />,
    Label: ({ children, htmlFor }: Kids & { htmlFor?: string }) => (
      <label htmlFor={htmlFor}>{children}</label>
    ),
    Switch: ({
      checked,
      onCheckedChange,
      id,
      'data-testid': testId
    }: {
      checked?: boolean
      onCheckedChange?: (v: boolean) => void
      id?: string
      'data-testid'?: string
    }) => (
      <button
        role="switch"
        id={id}
        data-testid={testId}
        aria-checked={!!checked}
        onClick={() => onCheckedChange?.(!checked)}
      />
    ),
    // A named Select exposes its change handler (`selectNamed`), so a test can pick.
    Select: ({
      value,
      name,
      onValueChange,
      children
    }: { value?: string; name?: string; onValueChange?: (v: string) => void } & Kids) => {
      if (name) selectHandlers()[name] = onValueChange
      return (
        <div data-select-value={value} data-select-name={name}>
          {children}
        </div>
      )
    },
    SelectTrigger: Pass,
    SelectValue: () => null,
    SelectContent: () => null,
    SelectItem: () => null,
    Card: Div,
    CardHeader: Div,
    CardTitle: Div,
    CardDescription: Div,
    CardContent: Div,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: () => null,
    AlertDialog: () => null,
    AlertDialogAction: Pass,
    AlertDialogCancel: Pass,
    AlertDialogContent: Pass,
    AlertDialogDescription: Pass,
    AlertDialogFooter: Pass,
    AlertDialogHeader: Pass,
    AlertDialogTitle: Pass,
    Dialog: ({ open, children }: { open: boolean } & Kids) => (open ? <div>{children}</div> : null),
    DialogContent: Div,
    SettingsLayout: Div,
    unifiedThemes: [],
    getThemeVariant: () => ({
      terminal: { background: '', red: '', green: '', yellow: '', blue: '', magenta: '', cyan: '' }
    }),
    safeRandomUUID: () => 'uuid',
    parseTerminalOptionAsMeta: () => 'auto',
    toast: { success: vi.fn(), error: vi.fn() }
  }
})

vi.mock('@slayzone/telemetry/client', () => {
  const tracker = {
    track: vi.fn(),
    trackTask: vi.fn(),
    trackProject: vi.fn(),
    trackShortcut: vi.fn()
  }
  return { useTrack: () => tracker, useTelemetry: () => ({}), TelemetrySettings: () => null }
})
vi.mock('@slayzone/tags/client', () => ({ CreateTagDialog: () => null }))
vi.mock('../ThemeContext', () => ({
  useTheme: () => ({
    preference: 'dark',
    setPreference: vi.fn(),
    themeId: 't',
    setThemeId: vi.fn(),
    splitThemes: false,
    setSplitThemes: vi.fn(),
    themeIdDark: 't',
    setThemeIdDark: vi.fn(),
    themeIdLight: 't',
    setThemeIdLight: vi.fn(),
    terminalOverrideThemeId: '',
    setTerminalOverrideThemeId: vi.fn(),
    editorOverrideThemeId: '',
    setEditorOverrideThemeId: vi.fn()
  })
}))
vi.mock('@slayzone/tabs-state', () => ({
  useTabStore: (sel: (s: { projectScopedTabs: boolean }) => unknown) =>
    sel({ projectScopedTabs: false })
}))

const { LabsSettingsTab } = await import('./LabsSettingsTab')
const { McpSettingsTab } = await import('./McpSettingsTab')
const { WorktreesSettingsTab } = await import('./WorktreesSettingsTab')
const { TasksSettingsTab } = await import('./TasksSettingsTab')
const { AboutSettingsTab } = await import('./AboutSettingsTab')
const { CliSettingsTab } = await import('./CliSettingsTab')
const { TagsSettingsTab } = await import('./TagsSettingsTab')
const { DiagnosticsSettingsTab } = await import('./DiagnosticsSettingsTab')
const { BackupSettingsTab } = await import('./BackupSettingsTab')
const { AppearanceSettingsTab } = await import('./AppearanceSettingsTab')
const { usePanelSettings } = await import('./panels-settings/usePanelSettings')
const { ProjectTaskSettings } = await import('../view/ProjectTaskSettings')

let queryClient: QueryClient
function wrapper({ children }: Kids) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
function renderTab(ui: React.ReactElement) {
  return render(ui, { wrapper })
}
async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
  })
}
async function refetchAll(): Promise<void> {
  await act(async () => {
    await queryClient.refetchQueries()
  })
  await flush()
}
const switchState = (id: string) =>
  (document.getElementById(id) as HTMLElement).getAttribute('aria-checked')
/** Unnamed selects' values, in order (named ones: {@link namedSelectValues}). */
const selectValues = () =>
  [...document.querySelectorAll('[data-select-value]:not([data-select-name])')].map((e) =>
    e.getAttribute('data-select-value')
  )
const namedSelectValues = () =>
  Object.fromEntries(
    [...document.querySelectorAll('[data-select-name]')].map((e) => [
      e.getAttribute('data-select-name'),
      e.getAttribute('data-select-value')
    ])
  )
function selectHandlers(): Record<string, ((v: string) => void) | undefined> {
  const g = globalThis as { __selectHandlers?: Record<string, ((v: string) => void) | undefined> }
  return (g.__selectHandlers ??= {})
}

beforeEach(() => {
  results = {}
  mutations = []
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } }
  })
})
afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe('LabsSettingsTab', () => {
  it('mirrors the flags, keeps local toggles, re-seeds on new data', async () => {
    clientLabs = null
    clientHostCalls = []
    renderTab(<LabsSettingsTab />)
    expect(switchState('labs_tests_panel')).toBe('false')
    act(() => setClientLabs({ testsPanel: true, loopMode: false, slayMode: false }))
    expect(switchState('labs_tests_panel')).toBe('true')
    expect(switchState('labs_loop_mode')).toBe('false')
    expect(switchState('labs_slay_mode')).toBe('false')

    fireEvent.click(document.getElementById('labs_loop_mode') as HTMLElement)
    await flush()
    expect(switchState('labs_loop_mode')).toBe('true')
    // Through this device's client host — never a hub mutation.
    expect(clientHostCalls).toEqual([['labs.set', 'loopMode', true]])
    expect(mutations).toEqual([])

    act(() => setClientLabs({ testsPanel: false, loopMode: true, slayMode: true }))
    expect(switchState('labs_tests_panel')).toBe('false')
    expect(switchState('labs_loop_mode')).toBe('true')
    expect(switchState('labs_slay_mode')).toBe('true')
  })

  it('seeds straight from the current snapshot on remount', async () => {
    setClientLabs({ testsPanel: true, loopMode: true, slayMode: true })
    renderTab(<LabsSettingsTab />)
    cleanup()
    renderTab(<LabsSettingsTab />)
    expect(switchState('labs_tests_panel')).toBe('true')
    expect(switchState('labs_loop_mode')).toBe('true')
  })
})

describe('McpSettingsTab', () => {
  it('shows the stored + active port; typed edits survive until new data', async () => {
    results['settings.get'] = (input: unknown) =>
      (input as { key: string }).key === 'mcp_preferred_port' ? '4000' : '4100'
    renderTab(<McpSettingsTab />)
    const input = () => screen.getByPlaceholderText('auto') as HTMLInputElement
    expect(input().value).toBe('')
    expect(screen.getByText('not running')).toBeTruthy()
    await flush()
    expect(input().value).toBe('4000')
    expect(screen.getByText('4100')).toBeTruthy()

    fireEvent.change(input(), { target: { value: '4001' } })
    await refetchAll() // same data → no re-seed
    expect(input().value).toBe('4001')

    results['settings.get'] = (i: unknown) =>
      (i as { key: string }).key === 'mcp_preferred_port' ? null : null
    await refetchAll()
    expect(input().value).toBe('')
    expect(screen.getByText('not running')).toBeTruthy()
  })
})

describe('WorktreesSettingsTab', () => {
  it('seeds every control from its setting', async () => {
    const values: Record<string, string | null> = {
      worktree_base_path: '../wt',
      auto_create_worktree_on_task_create: '1',
      worktree_copy_behavior: 'none',
      worktree_submodule_init: 'skip',
      worktree_copy_presets: JSON.stringify([{ id: 'p', name: 'Mine', pathGlobs: ['a'] }])
    }
    results['settings.get'] = (i: unknown) => values[(i as { key: string }).key] ?? null
    renderTab(<WorktreesSettingsTab />)
    await flush()
    const base = screen.getByPlaceholderText(
      '../{project-folder-name}-workspaces'
    ) as HTMLInputElement
    expect(base.value).toBe('../wt')
    expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(true)
    expect(selectValues()).toEqual(['none', 'skip'])
    expect(screen.getByDisplayValue('Mine')).toBeTruthy()

    fireEvent.change(base, { target: { value: '../typed' } })
    await refetchAll()
    expect(base.value).toBe('../typed')
  })

  it('marks tasks done when their PR merges by default, and saves the switch', async () => {
    results['settings.get'] = () => null
    renderTab(<TasksSettingsTab />)
    await flush()
    const prSwitch = screen.getByTestId('pr-merge-marks-done')
    expect(prSwitch.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(prSwitch)
    await flush()
    expect(prSwitch.getAttribute('aria-checked')).toBe('false')
    expect(mutations).toContainEqual({
      path: 'settings.set',
      input: { key: 'pr_merge_marks_done', value: '0' }
    })
  })

  it('shows the hub PR → status mapping (defaults) and saves an edit as only what differs', async () => {
    results['settings.get'] = () => null
    renderTab(<TasksSettingsTab />)
    await flush()
    expect(namedSelectValues()).toEqual({
      'pr-status-draft': 'in_progress',
      'pr-status-ready': 'review',
      'pr-status-changes_requested': 'in_progress',
      'pr-status-approved': 'stay',
      'pr-status-merged': 'done',
      'pr-status-closed': 'stay'
    })
    act(() => selectHandlers()['pr-status-closed']?.('canceled'))
    await flush()
    expect(mutations).toContainEqual({
      path: 'settings.set',
      input: { key: 'pr_status_mapping', value: JSON.stringify({ closed: 'canceled' }) }
    })
    expect(namedSelectValues()['pr-status-closed']).toBe('canceled')
  })

  it("shows the hub's saved mapping", async () => {
    results['settings.get'] = (i: unknown) =>
      (i as { key: string }).key === 'pr_status_mapping' ? JSON.stringify({ ready: 'todo' }) : null
    renderTab(<TasksSettingsTab />)
    await flush()
    expect(namedSelectValues()['pr-status-ready']).toBe('todo')
  })

  it('the PR settings live on the Tasks page, not Worktrees', async () => {
    results['settings.get'] = () => null
    renderTab(<WorktreesSettingsTab />)
    await flush()
    expect(screen.queryByTestId('pr-merge-marks-done')).toBeNull()
    expect(screen.queryByTestId('pr-status-mapping')).toBeNull()
  })

  it('shows the PR switch off when the hub has it off', async () => {
    results['settings.get'] = (i: unknown) =>
      (i as { key: string }).key === 'pr_merge_marks_done' ? '0' : null
    renderTab(<TasksSettingsTab />)
    await flush()
    expect(screen.getByTestId('pr-merge-marks-done').getAttribute('aria-checked')).toBe('false')
  })

  it('falls back to the built-in presets for empty, invalid or failed preset data', async () => {
    results['settings.get'] = (i: unknown) =>
      (i as { key: string }).key === 'worktree_copy_presets' ? 'not json' : null
    renderTab(<WorktreesSettingsTab />)
    await flush()
    expect(screen.getByDisplayValue('All ignored files')).toBeTruthy()
    expect(selectValues()).toEqual(['ask', 'auto'])
    cleanup()
    queryClient.clear()

    results['settings.get'] = (i: unknown) => {
      if ((i as { key: string }).key === 'worktree_copy_presets') throw new Error('nope')
      return null
    }
    renderTab(<WorktreesSettingsTab />)
    await flush()
    expect(screen.getByDisplayValue('Env files only')).toBeTruthy()
  })
})

describe('AboutSettingsTab', () => {
  it('shows the version and the default database path once loaded', async () => {
    results['settings.get'] = null
    results['app.meta.getVersion'] = '1.2.3'
    renderTab(<AboutSettingsTab />)
    await flush()
    expect(screen.getByText('Location: Default location (userData)')).toBeTruthy()
    expect(screen.getByTestId('about-version').textContent).toBe('SlayZone 1.2.3')
  })

  it('shows an explicit database path', async () => {
    results['settings.get'] = '/data/slay.db'
    renderTab(<AboutSettingsTab />)
    await flush()
    expect(screen.getByText('Location: /data/slay.db')).toBeTruthy()
  })
})

describe('CliSettingsTab', () => {
  it('shows the CLI status once loaded', async () => {
    results['app.meta.checkCliInstalled'] = { installed: true, path: '/usr/local/bin/slay' }
    renderTab(<CliSettingsTab />)
    expect(screen.getByText('Not installed')).toBeTruthy()
    await flush()
    expect(screen.getByText('Installed at /usr/local/bin/slay')).toBeTruthy()
  })

  it('says when the CLI is not installed', async () => {
    results['app.meta.checkCliInstalled'] = { installed: false }
    renderTab(<CliSettingsTab />)
    await flush()
    expect(screen.getByText('Not installed')).toBeTruthy()
  })
})

describe('TagsSettingsTab', () => {
  it('lists the project tags from the query', async () => {
    results['tags.list'] = [
      { id: 't1', name: 'Bug', project_id: 'p1', color: '#000', sort_order: 0 },
      { id: 't2', name: 'Other', project_id: 'p2', color: '#000', sort_order: 0 }
    ]
    renderTab(<TagsSettingsTab projectId="p1" />)
    await flush()
    expect(screen.getByText('Bug')).toBeTruthy()
    expect(screen.queryByText('Other')).toBeNull()
  })
})

describe('DiagnosticsSettingsTab', () => {
  it('seeds the toggles and retention from the config', async () => {
    results['diagnostics.getConfig'] = {
      enabled: false,
      verbose: true,
      includePtyOutput: false,
      retentionDays: 30
    }
    results['app.meta.getSidecarStatus'] = null
    renderTab(<DiagnosticsSettingsTab />)
    expect(screen.getByDisplayValue('14')).toBeTruthy()
    await flush()
    expect(screen.getByDisplayValue('30')).toBeTruthy()
    const boxes = (screen.getAllByRole('checkbox') as HTMLInputElement[]).map((b) => b.checked)
    expect(boxes.slice(0, 3)).toEqual([false, true, false])
  })
})

describe('BackupSettingsTab', () => {
  it('seeds the backup settings from the query', async () => {
    results['computers.list'] = []
    results['app.backup.list'] = []
    results['app.backup.getSettings'] = {
      autoEnabled: true,
      intervalMinutes: 30,
      maxAutoBackups: 5,
      nextBackupNumber: 1
    }
    renderTab(<BackupSettingsTab />)
    expect(screen.getAllByRole('switch')[0].getAttribute('aria-checked')).toBe('false')
    await flush()
    expect(screen.getAllByRole('switch')[0].getAttribute('aria-checked')).toBe('true')
    expect(selectValues()).toEqual(['', '30', '5'])
  })
})

describe('AppearanceSettingsTab', () => {
  it('seeds the controls from getAll and re-seeds on new data', async () => {
    let all: Record<string, string> = {
      terminal_font_size: '15',
      editor_font_size: '12',
      notes_line_spacing: 'compact',
      chat_width: 'wide',
      reduce_motion: '1'
    }
    results['settings.getAll'] = () => all
    renderTab(<AppearanceSettingsTab />)
    await flush()
    const vals = selectValues()
    expect(vals).toContain('15')
    expect(vals).toContain('12')
    expect(vals).toContain('compact')
    expect(vals).toContain('wide')

    all = { ...all, terminal_font_size: '18' }
    await refetchAll()
    expect(selectValues()).toContain('18')
  })
})

describe('usePanelSettings', () => {
  const panelConfig = (name: string) =>
    JSON.stringify({
      viewEnabled: {},
      order: [],
      webPanels: [{ id: 'web:x', name, baseUrl: 'https://x.dev', shortcut: 'y' }]
    })

  it('keeps unsaved web-panel edits when unrelated panel config refreshes', async () => {
    let all: Record<string, string> = { panel_config: panelConfig('First') }
    results['settings.getAll'] = () => all
    const { result } = renderHook(() => usePanelSettings('panels/web:x', vi.fn()), { wrapper })
    await flush()
    act(() => {
      result.current.setEditPanelName('Draft name')
      result.current.setEditPanelUrl('https://draft.dev')
    })

    const next = JSON.parse(all.panel_config)
    next.viewEnabled = { task: { 'web:x': true } }
    all = { ...all, panel_config: JSON.stringify(next) }
    await refetchAll()

    expect(result.current.editPanelName).toBe('Draft name')
    expect(result.current.editPanelUrl).toBe('https://draft.dev')
  })

  it('seeds from getAll and seeds the web-panel edit form for the active tab', async () => {
    let all: Record<string, string> = {
      panel_config: panelConfig('First'),
      terminal_font_family: 'Fira',
      diff_wrap: '1'
    }
    results['settings.getAll'] = () => all
    const navigateTo = vi.fn()
    const { result, rerender } = renderHook(
      ({ tab }: { tab: string }) => usePanelSettings(tab, navigateTo),
      { wrapper, initialProps: { tab: 'panels/terminal' } }
    )
    expect(result.current.terminalFontFamily).toBe('Menlo, Monaco, "Courier New", monospace')
    await flush()
    expect(result.current.terminalFontFamily).toBe('Fira')
    expect(result.current.diffWrap).toBe(true)
    expect(result.current.editPanelName).toBe('')

    rerender({ tab: 'panels/web:x' })
    expect(result.current.editPanelName).toBe('First')
    expect(result.current.editPanelShortcut).toBe('y')

    act(() => result.current.setEditPanelName('typed'))
    rerender({ tab: 'panels/web:x' })
    expect(result.current.editPanelName).toBe('typed')

    all = { ...all, panel_config: panelConfig('Second') }
    await refetchAll()
    expect(result.current.editPanelName).toBe('Second')
  })
})

describe('ProjectTaskSettings: PR → status mapping', () => {
  const columns = [
    { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' as const },
    {
      id: 'doing',
      label: 'In Progress',
      color: 'yellow',
      position: 1,
      category: 'started' as const
    },
    { id: 'qa', label: 'QA', color: 'purple', position: 2, category: 'started' as const },
    { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' as const }
  ]
  const effective = (mapping: unknown, source: 'project' | 'hub' | 'default') => (i: unknown) =>
    (i as { key: string }).key === 'pr_status_mapping'
      ? { value: mapping === null ? null : JSON.stringify(mapping), source }
      : { value: null, source: 'default' }

  it("shows the hub's mapping resolved on this board, and editing makes it the project's own", async () => {
    results['settings.effective'] = effective({ ready: 'qa' }, 'hub')
    renderTab(<ProjectTaskSettings projectId="p1" columns={columns} />)
    await flush()
    const values = namedSelectValues()
    expect(values['pr-status-draft']).toBe('doing')
    expect(values['pr-status-ready']).toBe('qa')
    expect(values['pr-status-merged']).toBe('done')
    expect(screen.getByTestId('pr-status-mapping-source').textContent).toBe('From hub')
    act(() => selectHandlers()['pr-status-approved']?.('shipped'))
    await flush()
    expect(mutations).toContainEqual({
      path: 'settings.setProjectOverride',
      input: {
        projectId: 'p1',
        key: 'pr_status_mapping',
        value: JSON.stringify({ ready: 'qa', approved: 'shipped' })
      }
    })
  })

  it("a project's own mapping can be reset to the hub's", async () => {
    results['settings.effective'] = effective({ closed: 'todo' }, 'project')
    renderTab(<ProjectTaskSettings projectId="p1" columns={columns} />)
    await flush()
    expect(screen.getByTestId('pr-status-mapping-source').textContent).toBe('Set for this project')
    fireEvent.click(screen.getByTestId('pr-status-mapping-reset'))
    await flush()
    expect(mutations).toContainEqual({
      path: 'settings.clearProjectOverride',
      input: { projectId: 'p1', key: 'pr_status_mapping' }
    })
  })
})

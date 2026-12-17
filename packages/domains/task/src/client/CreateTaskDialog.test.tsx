// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Controller } from 'react-hook-form'

/**
 * A task row is FK-bound to its project (`tasks.project_id REFERENCES
 * projects(id)`), and under multi-hub federation that project lives in exactly
 * ONE hub's SQLite DB. The dialog therefore has to send `task.create` — and
 * every call that follows it — to the hub that OWNS the selected project, not
 * to the ambient (default-hub) client it happens to be mounted under. Sending
 * it to the default hub is what produced "FOREIGN KEY constraint failed" when
 * creating a task on a remote hub's project.
 */

// --- per-hub client spies -------------------------------------------------

const ambient = {
  task: { create: { mutate: vi.fn() } },
  tags: { setForTask: { mutate: vi.fn(() => Promise.resolve({ ok: true })) } },
  settings: { get: { query: vi.fn(() => Promise.resolve('0')) } },
  projects: { list: { query: vi.fn(() => Promise.resolve([])) } },
  template: { getByProject: { query: vi.fn(() => Promise.resolve([])) } }
}
const remote = {
  task: { create: { mutate: vi.fn() } },
  tags: { setForTask: { mutate: vi.fn(() => Promise.resolve({ ok: true })) } },
  settings: { get: { query: vi.fn(() => Promise.resolve('0')) } },
  projects: { list: { query: vi.fn(() => Promise.resolve([])) } },
  template: { getByProject: { query: vi.fn(() => Promise.resolve([])) } }
}

/**
 * The default hub (`getTrpcClient()`): where the user's default layout for new tasks
 * is read (`withDefaultPanelLayout`). Nothing stored, so new tasks get no layout. Kept
 * apart from `ambient` so the per-project reads above stay attributable.
 */
const defaultHub = {
  settings: { get: { query: vi.fn(() => Promise.resolve(null)) } }
}

/** Ownership: `p-remote` lives on hub `remote-a`, everything else on the default. */
const hubIdFor = (projectId?: string): string | undefined =>
  projectId === 'p-remote' ? 'remote-a' : projectId ? 'local' : undefined

const noteTaskHub = vi.fn()

// The domain's typed view (`./trpc`) re-exports the runtime; point it at this mock.
vi.mock('./trpc', async () => await import('@slayzone/transport/client'))
vi.mock('@slayzone/transport/client', () => ({
  useTRPC: () => ({
    projects: { list: { queryOptions: () => ({ __data: [] }) } }
  }),
  useTRPCClient: () => ambient,
  getTrpcClient: () => defaultHub,
  // The seam under test: the dialog must resolve its client from the selected
  // project, and the real implementation of this hook is covered by
  // hubOwnershipStore.test.ts.
  useClientForProject: (projectId?: string) =>
    hubIdFor(projectId) === 'remote-a' ? remote : ambient,
  useHubIdForProject: (projectId?: string) => hubIdFor(projectId),
  useHubOwnershipStore: { getState: () => ({ noteTaskHub }) }
}))

// The code reads the query hooks through the pane-aware wrappers: the same stubs.
vi.mock('@slayzone/transport/client/pane-queries', async () => {
  const stubbed = await import('@tanstack/react-query')
  return { useQuery: stubbed.useQuery }
})
vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: { __data?: unknown }) => ({ data: opts?.__data ?? [], isSuccess: true }),
  useMutation: (opts: { mutationFn: (input: unknown) => Promise<unknown> }) => ({
    mutateAsync: opts.mutationFn
  })
}))

vi.mock('@slayzone/projects', () => ({
  ProjectSelect: ({ value }: { value?: string }) => <div data-testid="project-select">{value}</div>
}))
vi.mock('@slayzone/projects-contracts', () => ({ getDefaultStatus: () => 'inbox' }))
// Sharing (a hub with login) and the selected project's people: off unless a test turns it on.
const sharing = { enabled: false, userId: null as string | null }
let people: { id: string; name: string; email: string; projectRole: string }[] = []
vi.mock('@slayzone/projects/client', () => ({
  useSharingStatus: () => sharing,
  useProjectPeople: () => ({ people, loading: false })
}))
vi.mock('@slayzone/tags/client', () => ({ CreateTagDialog: () => null }))
vi.mock('@slayzone/telemetry/client', () => {
  const tracker = {
    track: vi.fn(),
    trackTask: vi.fn(),
    trackProject: vi.fn(),
    trackShortcut: vi.fn()
  }
  return { useTrack: () => tracker }
})

const SelectChoice = React.createContext<((v: string) => void) | undefined>(undefined)

vi.mock('@slayzone/ui', async () => {
  // Pure shortcut helpers the dialog renders with (key hints) — real ones, not stubs.
  const { formatKeysForDisplay, isPrimaryModifier } = await vi.importActual<
    typeof import('../../../../shared/ui/src/shortcut-definitions')
  >('../../../../shared/ui/src/shortcut-definitions')
  const pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>
  return {
    formatKeysForDisplay,
    isPrimaryModifier,
    Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
      open ? <div>{children}</div> : null,
    DialogContent: pass,
    DialogHeader: pass,
    DialogTitle: pass,
    Form: pass,
    FormItem: pass,
    FormLabel: pass,
    FormControl: pass,
    FormMessage: () => null,
    FormField: ({ control, name, render }: React.ComponentProps<typeof Controller>) => (
      <Controller control={control} name={name} render={render} />
    ),
    Input: (props: React.ComponentProps<'input'>) => <input {...props} />,
    Textarea: (props: React.ComponentProps<'textarea'>) => <textarea {...props} />,
    // `variant`/`size` are styling-only in the real Button — dropped here so
    // they don't leak onto the DOM node as unknown attributes.
    Button: ({
      children,
      variant,
      size,
      ...rest
    }: React.ComponentProps<'button'> & { variant?: string; size?: string }) => (
      <button {...rest}>{children}</button>
    ),
    // Each item is a button choosing its value, so a test can pick one.
    Select: ({
      onValueChange,
      children
    }: {
      onValueChange?: (v: string) => void
      children?: React.ReactNode
    }) => <SelectChoice.Provider value={onValueChange}>{children}</SelectChoice.Provider>,
    SelectContent: pass,
    SelectItem: ({ value, children }: { value: string; children?: React.ReactNode }) => (
      <SelectChoice.Consumer>
        {(choose) => (
          <button type="button" role="option" onClick={() => choose?.(value)}>
            {children}
          </button>
        )}
      </SelectChoice.Consumer>
    ),
    SelectTrigger: pass,
    SelectValue: () => null,
    Popover: pass,
    PopoverTrigger: pass,
    PopoverContent: pass,
    Calendar: () => null,
    Checkbox: ({
      checked,
      onCheckedChange
    }: {
      checked?: boolean
      onCheckedChange?: (checked: boolean) => void
    }) => (
      <input
        type="checkbox"
        checked={!!checked}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
    ),
    buildStatusOptions: () => [{ value: 'inbox', label: 'Inbox' }],
    cn: (...a: unknown[]) => a.filter(Boolean).join(' '),
    toast: { success: vi.fn(), error: vi.fn() }
  }
})

const { CreateTaskDialog } = await import('./CreateTaskDialog')
const { toast } = await import('@slayzone/ui')

function renderDialog(projectId: string, onCreatedAndOpen?: (task: unknown) => void) {
  return render(
    <CreateTaskDialog
      open
      onOpenChange={() => {}}
      onCreated={() => {}}
      onCreatedAndOpen={onCreatedAndOpen}
      draft={{ projectId, title: 'Task on the VPS hub' }}
      tags={[]}
    />
  )
}

/** Submit the form (the title is pre-filled by the draft). */
function submit(): void {
  const create = screen.getAllByRole('button').find((b) => b.textContent?.startsWith('Create'))
  fireEvent.click(create as HTMLElement)
}

describe('CreateTaskDialog — hub routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ambient.task.create.mutate.mockResolvedValue({ id: 't-1', title: 'Task on the VPS hub' })
    remote.task.create.mutate.mockResolvedValue({ id: 't-1', title: 'Task on the VPS hub' })
  })
  afterEach(cleanup)

  it('creates on the hub that owns the project, never the ambient one', async () => {
    renderDialog('p-remote')
    submit()
    await waitFor(() => expect(remote.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(remote.task.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p-remote', title: 'Task on the VPS hub' })
    )
    expect(ambient.task.create.mutate).not.toHaveBeenCalled()
  })

  it('reads the auto-worktree decision from the owning hub too', async () => {
    renderDialog('p-remote')
    submit()
    await waitFor(() => expect(remote.task.create.mutate).toHaveBeenCalled())
    expect(remote.settings.get.query).toHaveBeenCalledWith({
      key: 'auto_create_worktree_on_task_create'
    })
    expect(ambient.settings.get.query).not.toHaveBeenCalled()
  })

  it('notes the new task id against its hub so its tab opens on the right hub', async () => {
    renderDialog('p-remote')
    submit()
    await waitFor(() => expect(noteTaskHub).toHaveBeenCalledWith('t-1', 'remote-a'))
  })

  it('a default-hub project still goes through the ambient client (single-hub unchanged)', async () => {
    renderDialog('p-local')
    submit()
    await waitFor(() => expect(ambient.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(remote.task.create.mutate).not.toHaveBeenCalled()
  })
})

describe('CreateTaskDialog — open after create', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ambient.task.create.mutate.mockResolvedValue({ id: 't-1', title: 'Task on the VPS hub' })
  })
  afterEach(cleanup)

  // The hub hands a task created to be opened at once its project's warm agent; it
  // must not for one that is only created (the agent would wait for a spawn that
  // never comes, then be killed).
  it('plain Create does not ask for the warm agent', async () => {
    renderDialog('p-local', () => {})
    submit()
    await waitFor(() => expect(ambient.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(ambient.task.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ openAfterCreate: false })
    )
  })

  it('Create + open asks for it', async () => {
    const opened = vi.fn()
    renderDialog('p-local', opened)
    const createAndOpen = screen
      .getAllByRole('button')
      .find((b) => b.textContent?.startsWith('Create + open'))
    fireEvent.click(createAndOpen as HTMLElement)
    await waitFor(() => expect(ambient.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(ambient.task.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ openAfterCreate: true })
    )
    await waitFor(() => expect(opened).toHaveBeenCalled())
  })
})

describe('CreateTaskDialog — assignee', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ambient.task.create.mutate.mockResolvedValue({ id: 't-1', title: 'Task on the VPS hub' })
  })
  afterEach(() => {
    cleanup()
    sharing.enabled = false
    sharing.userId = null
    people = []
  })

  it('no picker and no assignee without sharing (a hub without login)', async () => {
    renderDialog('p-local')
    expect(screen.queryByTestId('create-task-assignee')).toBeNull()
    submit()
    await waitFor(() => expect(ambient.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(ambient.task.create.mutate.mock.calls[0][0].assigneeUserId).toBeUndefined()
  })

  it("lists the project's people; the one picked is sent with the create", async () => {
    sharing.enabled = true
    sharing.userId = 'u_me'
    people = [
      { id: 'u_me', name: 'Me Myself', email: 'me@x.io', projectRole: 'owner' },
      { id: 'u_ada', name: 'Ada', email: 'ada@x.io', projectRole: 'edit' }
    ]
    renderDialog('p-local')
    expect(screen.getByTestId('create-task-assignee')).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Me Myself (me)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: 'Ada' }))
    submit()
    await waitFor(() => expect(ambient.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(ambient.task.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeUserId: 'u_ada' })
    )
  })

  it('Nobody (the default) sends no assignee', async () => {
    sharing.enabled = true
    sharing.userId = 'u_me'
    people = [{ id: 'u_me', name: 'Me', email: 'me@x.io', projectRole: 'owner' }]
    renderDialog('p-local')
    submit()
    await waitFor(() => expect(ambient.task.create.mutate).toHaveBeenCalledTimes(1))
    expect(ambient.task.create.mutate.mock.calls[0][0].assigneeUserId).toBeUndefined()
  })
})

describe('CreateTaskDialog — a failed create is shown, never swallowed', () => {
  // Before: the rejection escaped as an unhandled promise rejection, so "Create"
  // did nothing visible (hub SQL error "30 values for 31 columns", 2026-11-29).
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('the hub refusing the create shows its error and keeps the dialog', async () => {
    ambient.task.create.mutate.mockRejectedValue(new Error('30 values for 31 columns'))
    const created = vi.fn()
    const opened = vi.fn()
    render(
      <CreateTaskDialog
        open
        onOpenChange={() => {}}
        onCreated={created}
        onCreatedAndOpen={opened}
        draft={{ projectId: 'p-local', title: 'Task on the VPS hub' }}
        tags={[]}
      />
    )
    const createAndOpen = screen
      .getAllByRole('button')
      .find((b) => b.textContent?.startsWith('Create + open'))
    fireEvent.click(createAndOpen as HTMLElement)
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('30 values for 31 columns'))
    )
    expect(created).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('tags failing after the create still opens the task, and says so', async () => {
    ambient.task.create.mutate.mockResolvedValue({ id: 't-1', title: 'Task on the VPS hub' })
    ambient.tags.setForTask.mutate.mockRejectedValueOnce(new Error('tag write refused'))
    const opened = vi.fn()
    render(
      <CreateTaskDialog
        open
        onOpenChange={() => {}}
        onCreated={() => {}}
        onCreatedAndOpen={opened}
        draft={{ projectId: 'p-local', title: 'Task on the VPS hub' }}
        tags={[{ id: 'tag-1', name: 'Urgent', color: '#000' } as never]}
      />
    )
    fireEvent.click(screen.getByLabelText('Urgent'))
    const createAndOpen = screen
      .getAllByRole('button')
      .find((b) => b.textContent?.startsWith('Create + open'))
    fireEvent.click(createAndOpen as HTMLElement)
    await waitFor(() => expect(opened).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('tag write refused'))
  })
})

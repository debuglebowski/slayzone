// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react'

/**
 * One hub's computer block — the list, enrollment, disable/delete, and the local-computer
 * process controls.
 *
 * The block is mounted per hub inside that hub's `<HubScope>`, so everything it
 * does is hub-scoped by construction. These tests stand in for that scope by
 * stamping a hub id onto the mocked tRPC builders (`__hub`) and routing the
 * mutation spies by it — which is what lets the "two blocks, two hubs" cases below
 * prove that a mint or delete cannot leak to the wrong hub.
 */

type MockComputer = {
  id: string
  name: string
  platform: string
  capabilities: string[]
  connected: boolean
  connectedAt: number | null
  lastSeenAt: number | null
  createdAt: number
  version?: string | null
  usable?: boolean
  upgradeStatus?: Record<string, unknown>
  disabledAt?: number | null
}

/** What the card sends to `computers.mintJoinToken`. */
type MintInput = { label: string; forUser?: string }
type Kids = { children?: React.ReactNode }

/** Per-hub computer lists, keyed by hub id. */
let computersByHub: Record<string, MockComputer[]> = {}
/** Per-hub `computers.takeovers` offers (a re-enrolled computer holding an offline one's chats). */
let takeoversByHub: Record<string, unknown[]> = {}
const replaceSpy = vi.fn((_input: { computerId: string; successorId: string }, _hub?: string) =>
  Promise.resolve({ ok: true as const })
)
/** Query lifecycle, so the loading / error / empty summaries can be exercised. */
let queryState: 'success' | 'loading' | 'error' = 'success'
/** Where this app's own computer stands on each remote hub (main-process state). */
let localComputerHubs: Record<
  string,
  {
    state: 'joining' | 'joined' | 'offline' | 'failed'
    computerId: string | null
    error: string | null
  }
> = {}

const mintSpy = vi.fn(() =>
  Promise.resolve({
    token: 'szjt1.MOCKTOKEN',
    label: 'x',
    hubUrl: 'ws://127.0.0.1:51100/computers'
  })
)
const deleteSpy = vi.fn(() => Promise.resolve({ ok: true as const }))
const setDisabledSpy = vi.fn((_input: { computerId: string; disabled: boolean }, _hub?: string) =>
  Promise.resolve({ ok: true as const })
)
const remoteMintSpy = vi.fn((_input: MintInput, hub?: string) =>
  Promise.resolve({
    token: 'szjt1.REMOTETOKEN',
    label: 'x',
    // 'hub-lo' stands for a hub whose dial address is loopback — legitimate when
    // the computer is co-located, and the case the token dialog must warn about.
    hubUrl:
      hub === 'hub-lo' ? 'ws://127.0.0.1:51100/computers' : 'wss://hub-b.example.com:8443/computers'
  })
)
const remoteDeleteSpy = vi.fn(() => Promise.resolve({ ok: true as const }))
/** `computers.rename`, tagged with the hub whose card asked. */
const renameSpy = vi.fn((_input: { computerId: string; name: string }, _hub?: string) =>
  Promise.resolve({ ok: true as const })
)

/**
 * The local computer is cycled over the DESKTOP BRIDGE, not tRPC — it is a child of
 * the main process, which the hub has no handle on.
 */
const restartLocalComputerSpy = vi.fn(() => Promise.resolve({ ok: true as const }))
let localComputerStatus: unknown = null

/** The manual "re-check which computers are connected" round trip. */
const refetchSpy = vi.fn((_hub?: string) => Promise.resolve({}))

/** Reads/writes of a computer's filesystem path-jail, tagged with the asking hub. */
const editRootsSpy = vi.fn(
  (_call: { op: 'load' | 'save'; hub: string; computerId: string; roots?: string[] }) => {}
)

/** Which hub's subtree is rendering — set by the test's `<Scope>` wrapper. */
let renderingHubId = 'local'

// The domain's typed view (`../trpc`) re-exports the runtime; point it at this mock.
vi.mock('./HubOwnCleanupStatus', () => ({ HubOwnCleanupStatus: () => null }))
// Its own suite (ComputerUnattachedSessions.test.tsx) covers it; this fake tRPC has no `pty`.
vi.mock('./ComputerUnattachedSessions', () => ({ ComputerUnattachedSessions: () => null }))

vi.mock('../trpc', async () => await import('@slayzone/transport/client'))
vi.mock('@slayzone/transport/client', () => ({
  LOCAL_COMPUTER_HUBS_KEY: ['local-computer-hubs'],
  // Live status pushes are wired in the component; these tests drive the list
  // directly, so the subscription is a no-op here.
  useSubscription: () => undefined,
  useTRPC: () => {
    const hub = renderingHubId
    return {
      computers: {
        list: { queryOptions: () => ({ __hub: hub }), queryFilter: () => ({ __hub: hub }) },
        mintJoinToken: { mutationOptions: () => ({ __key: 'mint', __hub: hub }) },
        onStatusChange: {
          subscriptionOptions: () => ({ __key: 'computers.onStatusChange' })
        },
        renameMachine: {
          mutationOptions: () => ({ __key: 'computers.renameMachine' })
        },
        delete: { mutationOptions: () => ({ __key: 'delete', __hub: hub }) },
        takeovers: {
          queryOptions: () => ({ __queryFn: () => takeoversByHub[hub] ?? [] }),
          queryFilter: () => ({ __key: 'computers.takeovers' })
        },
        replace: { mutationOptions: () => ({ __key: 'replace', __hub: hub }) },
        setDisabled: { mutationOptions: () => ({ __key: 'setDisabled', __hub: hub }) },
        rename: { mutationOptions: () => ({ __key: 'rename', __hub: hub }) },
        // Needs attention: no faults in these tests (the list renders nothing).
        listFaults: {
          queryOptions: () => ({ __queryFn: () => [] }),
          queryFilter: () => ({ __key: 'computers.listFaults' })
        },
        faultedTasks: { queryFilter: () => ({ __key: 'computers.faultedTasks' }) },
        retryFault: { mutationOptions: () => ({ __key: 'retryFault', __hub: hub }) },
        discardFault: { mutationOptions: () => ({ __key: 'discardFault', __hub: hub }) }
      }
    }
  },
  // The vanilla client, used only for the allowed-roots dialog's thunks. Tagged
  // with the rendering hub for the same reason the query proxy is: an edit made
  // from one hub's card must not read or write another hub's computer.
  useTRPCClient: () => {
    const hub = renderingHubId
    return {
      workspace: {
        listRoots: {
          query: (input: { computerId: string }) => {
            editRootsSpy({ op: 'load', hub, computerId: input.computerId })
            return Promise.resolve({ roots: ['/home/kalle'], home: '/home/kalle' })
          }
        },
        setAllowedRoots: {
          mutate: (input: { computerId: string; roots: string[] }) => {
            editRootsSpy({ op: 'save', hub, computerId: input.computerId, roots: input.roots })
            return Promise.resolve({ roots: input.roots, rejected: [] })
          }
        }
      }
    }
  },
  electronBootstrap: {
    restartLocalComputer: () => restartLocalComputerSpy(),
    getLocalComputerStatus: () => Promise.resolve(localComputerStatus),
    getLocalComputerHubs: () => Promise.resolve(localComputerHubs)
  }
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: {
    __hub?: string
    __queryFn?: () => unknown
    queryFn?: () => Promise<unknown>
    enabled?: boolean
  }) => {
    // Hooks FIRST, unconditionally. This mock serves three query shapes and an
    // early return above these would make the hook order depend on which shape
    // arrived — the exact rule React enforces, and it fires in a mock as readily
    // as in a component.
    const [data, setData] = React.useState<unknown>(undefined)
    const started = React.useRef(false)

    // A synchronous canned answer (git readiness). Settled immediately so the
    // marker renders in the same tick the row does.
    if (opts?.__queryFn) {
      return {
        data: opts.enabled === false ? undefined : opts.__queryFn(),
        isSuccess: true,
        isError: false,
        isPending: false
      }
    }
    // A plain-`queryFn` query (the allowed-roots dialog) is driven by its own
    // thunk, not by the computer roster. Running it is the point: the thunk is what
    // binds the read to a specific hub's client, which is exactly what the
    // per-hub routing assertion checks.
    if (opts?.queryFn) {
      if (opts.enabled !== false && !started.current) {
        started.current = true
        void opts.queryFn().then(setData)
      }
      return { data, isSuccess: data !== undefined, isError: false, isPending: data === undefined }
    }
    return {
      data: (opts?.__hub !== undefined ? computersByHub[opts.__hub] : undefined) ?? [],
      isSuccess: queryState === 'success',
      isError: queryState === 'error',
      isFetching: queryState === 'loading',
      // Records WHICH hub asked, so a refresh can be shown not to fan out.
      refetch: () => refetchSpy(opts?.__hub)
    }
  },
  useMutation: (opts: { __key?: string; __hub?: string }) => {
    const remote = opts?.__hub !== undefined && opts.__hub !== 'local'
    if (opts?.__key === 'replace') {
      return {
        mutateAsync: (input: { computerId: string; successorId: string }) =>
          replaceSpy(input, opts.__hub),
        isPending: false
      }
    }
    if (opts?.__key === 'rename') {
      return {
        mutateAsync: (input: { computerId: string; name: string }) => renameSpy(input, opts.__hub),
        isPending: false
      }
    }
    if (opts?.__key === 'setDisabled') {
      return {
        mutateAsync: (input: { computerId: string; disabled: boolean }) =>
          setDisabledSpy(input, opts.__hub),
        isPending: false
      }
    }
    const remove = opts?.__key === 'delete'
    return {
      mutateAsync: remove
        ? remote
          ? remoteDeleteSpy
          : deleteSpy
        : remote
          ? (input: MintInput) => remoteMintSpy(input, opts?.__hub)
          : mintSpy,
      isPending: false
    }
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn() })
}))

vi.mock('@slayzone/ui', () => {
  const Pass = ({ children }: Kids) => <>{children}</>
  return {
    Button: ({ children, onClick, disabled, ...props }: React.ComponentProps<'button'>) => (
      <button onClick={onClick} disabled={disabled} {...props}>
        {children}
      </button>
    ),
    IconButton: ({ children, onClick, disabled, ...props }: React.ComponentProps<'button'>) => (
      <button onClick={onClick} disabled={disabled} {...props}>
        {children}
      </button>
    ),
    Input: (props: React.ComponentProps<'input'>) => <input {...props} />,
    Skeleton: (props: React.ComponentProps<'div'>) => <div data-slot="skeleton" {...props} />,
    cn: (...parts: unknown[]) => parts.filter(Boolean).join(' '),
    AlertDialog: Pass,
    AlertDialogAction: ({ children, onClick, ...props }: React.ComponentProps<'button'>) => (
      <button onClick={onClick} {...props}>
        {children}
      </button>
    ),
    AlertDialogCancel: ({ children }: Kids) => <button>{children}</button>,
    AlertDialogContent: Pass,
    AlertDialogDescription: Pass,
    AlertDialogFooter: Pass,
    AlertDialogHeader: Pass,
    AlertDialogTitle: ({ children }: Kids) => <div>{children}</div>,
    Dialog: ({ open, children }: { open?: boolean } & Kids) => (open ? <>{children}</> : null),
    DialogContent: ({ children, ...props }: React.ComponentProps<'div'>) => (
      <div {...props}>{children}</div>
    ),
    DialogHeader: Pass,
    DialogTitle: ({ children }: Kids) => <div>{children}</div>,
    DialogDescription: ({ children }: Kids) => <div>{children}</div>,
    DialogFooter: Pass,
    toast: { success: vi.fn(), error: vi.fn() }
  }
})

import { HubCard, type HubCardSection } from './HubCard'
import { ComputerActionsProvider } from './ComputerActions'
import { useSettingsViewStore } from '../settings-view-store'

/** Stands in for `<HubScope>`: records whose subtree follows. */
function Scope({ hubId, children }: { hubId: string; children: React.ReactNode }) {
  renderingHubId = hubId
  return <>{children}</>
}

function makeComputer(overrides: Partial<MockComputer> = {}): MockComputer {
  return {
    id: 'r-1',
    name: 'mac-studio',
    platform: 'darwin-arm64',
    capabilities: ['pty', 'git'],
    connected: true,
    connectedAt: 111,
    lastSeenAt: 222,
    createdAt: 100,
    ...overrides
  }
}

/**
 * Identity / status / primary / more are SLOTS filled by `HubsSettingsTab` — the
 * card only positions them. Stand-ins here, so the header the tests see has the
 * same shape as production's.
 */
const identityFor = (label: string) => <span data-testid="hub-identity">{label}</span>
const statusFor = (label: string) => <span data-testid="hub-status-slot">{label} status</span>
const primaryFor = (label: string) => <button data-testid="hub-primary">{label} primary</button>
const moreFor = (label: string) => <button data-testid="hub-more">{label} more</button>

const card = (
  hubId: string,
  hubLabel: string,
  isLocalHub: boolean,
  ownComputerId: string | null = null,
  section: HubCardSection = 'all'
) => (
  <Scope hubId={hubId}>
    <HubCard
      hubId={hubId}
      hubLabel={hubLabel}
      isLocalHub={isLocalHub}
      ownComputerId={ownComputerId}
      headerTestId={isLocalHub ? 'hub-row-local' : 'hub-row-remote'}
      identity={identityFor(hubLabel)}
      status={statusFor(hubLabel)}
      primary={primaryFor(hubLabel)}
      more={moreFor(hubLabel)}
      section={section}
    />
  </Scope>
)

/** One local hub's card, inside the shared actions provider. */
async function renderLocal(): Promise<void> {
  await act(async () => {
    render(<ComputerActionsProvider>{card('local', 'Local', true)}</ComputerActionsProvider>)
  })
}

/** One remote hub's card — the only kind that enrolls. */
async function renderRemote(hubId = 'hub-b', label = 'Hub B'): Promise<void> {
  await act(async () => {
    render(<ComputerActionsProvider>{card(hubId, label, false)}</ComputerActionsProvider>)
  })
}

/** Two REMOTE cards, for the cases about list chrome the local hub doesn't have. */
async function renderTwoRemotes(): Promise<void> {
  await act(async () => {
    render(
      <ComputerActionsProvider>
        {card('hub-b', 'Hub B', false)}
        {card('hub-lo', 'Loopback hub', false)}
      </ComputerActionsProvider>
    )
  })
}

/** Two hubs' cards side by side, as the Hubs list mounts them. */
async function renderTwoHubs(): Promise<void> {
  await act(async () => {
    render(
      <ComputerActionsProvider>
        {card('local', 'Local', true)}
        {card('hub-b', 'Hub B', false)}
      </ComputerActionsProvider>
    )
  })
}

beforeEach(() => {
  computersByHub = {}
  takeoversByHub = {}
  replaceSpy.mockClear()
  queryState = 'success'
  // Reset per test: a readiness answer left over from a previous case would make
  // an unrelated row sprout a marker.
  renderingHubId = 'local'
  mintSpy.mockClear()
  deleteSpy.mockClear()
  setDisabledSpy.mockClear()
  renameSpy.mockClear()
  remoteMintSpy.mockClear()
  remoteDeleteSpy.mockClear()
  restartLocalComputerSpy.mockClear()
  localComputerStatus = null
  localComputerHubs = {}
  refetchSpy.mockClear()
})

afterEach(cleanup)

describe('HubCard', () => {
  // A computer enrolled again under a new id (its credentials lost) leaves its old row
  // offline, still owning its chats. The hub offers the takeover; the user confirms.
  it('offers replacing an offline computer with the one holding its chats', async () => {
    computersByHub['hub-b'] = [
      makeComputer({ id: 'old-0000-id', name: 'ci-box', connected: false, connectedAt: null }),
      makeComputer({ id: 'new-1111-id', name: 'ci-box' })
    ]
    takeoversByHub['hub-b'] = [
      {
        former: { id: 'old-0000-id', name: 'ci-box', lastSeenAt: 1, revoked: false },
        successor: { id: 'new-1111-id', name: 'ci-box', connected: true },
        conversations: 2,
        tasks: 1
      }
    ]
    await renderRemote()
    const offer = screen.getByTestId('computer-takeover')
    // Equal names are told apart by their ids.
    expect(offer.textContent).toContain('ci-box (new-1111) holds 2 chats of ci-box (old-0000)')
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-takeover-replace'))
    })
    // The successor is preselected from the offer; confirming replaces.
    expect(
      (screen.getByTestId('computer-replace-option-new-1111-id') as HTMLInputElement).checked
    ).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-replace-confirm'))
    })
    expect(replaceSpy).toHaveBeenCalledWith(
      { computerId: 'old-0000-id', successorId: 'new-1111-id' },
      'hub-b'
    )
  })

  it('offers "replace with…" on an offline computer only, choosing among the others', async () => {
    computersByHub['hub-b'] = [
      makeComputer({ id: 'old', name: 'build-old', connected: false, connectedAt: null }),
      makeComputer({ id: 'new', name: 'build-new' }),
      makeComputer({ id: 'other', name: 'laptop' })
    ]
    await renderRemote()
    // Only the offline row: a connected computer is still itself.
    expect(screen.getAllByTestId('computer-replace')).toHaveLength(1)
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-replace'))
    })
    expect(screen.queryByTestId('computer-replace-option-old')).toBeNull()
    // Nothing preselected without evidence: confirm waits for a choice.
    expect((screen.getByTestId('computer-replace-confirm') as HTMLButtonElement).disabled).toBe(
      true
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-replace-option-new'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-replace-confirm'))
    })
    expect(replaceSpy).toHaveBeenCalledWith({ computerId: 'old', successorId: 'new' }, 'hub-b')
  })

  it('offers enrollment with no mode to enable and no hub picker', async () => {
    await renderRemote()
    expect(screen.getByTestId('computer-add-open').hasAttribute('disabled')).toBe(false)
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    expect(screen.getByTestId('computer-add').hasAttribute('disabled')).toBe(false)
    // The block IS the hub, so there is nothing to pick. This is the affordance
    // the nesting exists to delete.
    expect(screen.queryByTestId('computer-add-hub')).toBeNull()
  })

  it('mints an enrollment token and shows it once', async () => {
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add'))
    })
    expect(remoteMintSpy).toHaveBeenCalled()
    // Nobody named: no `forUser` sent (a hub without login mints as before).
    expect((remoteMintSpy.mock.calls[0]![0] as { forUser?: string }).forUser).toBeUndefined()
    await waitFor(() => {
      expect(screen.getByTestId('computer-minted-token')).toBeDefined()
    })
  })

  // T-20: a hub with login mints only FOR a named user, who owns the computer.
  it('sends the user the computer is for', async () => {
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    fireEvent.change(screen.getByTestId('computer-enroll-for'), {
      target: { value: ' bob@example.com ' }
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add'))
    })
    expect(remoteMintSpy.mock.calls[0]![0]).toEqual({
      label: 'computer',
      forUser: 'bob@example.com'
    })
  })

  it('dismisses the minted token via the Done control', async () => {
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add'))
    })
    await waitFor(() => expect(screen.getByTestId('computer-minted-token')).toBeDefined())
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-token-dismiss'))
    })
    expect(screen.queryByTestId('computer-minted-token')).toBeNull()
  })

  it('says which computer runs a release that cannot confirm chat writes, and what to do', async () => {
    computersByHub = {
      local: [
        makeComputer({ version: '0.36.4' }),
        makeComputer({ id: 'r-2', name: 'linux-box', version: '0.36.2' })
      ]
    }
    await renderLocal()
    const notes = screen.getAllByTestId('computer-outdated')
    expect(notes).toHaveLength(1)
    expect(notes[0]!.textContent).toContain('linux-box runs SlayZone 0.36.2')
    expect(notes[0]!.textContent).toContain('slay computer restart linux-box')
  })

  it('renders enrolled computers as rows', async () => {
    computersByHub = {
      local: [
        makeComputer(),
        makeComputer({ id: 'r-2', name: 'linux-box', platform: 'linux-x64', connected: false })
      ]
    }
    await renderLocal()
    expect(screen.getAllByTestId('computer-row').length).toBe(2)
    expect(screen.getByText('mac-studio')).toBeDefined()
    expect(screen.getByText('linux-box')).toBeDefined()
    expect(screen.getByText('darwin-arm64')).toBeDefined()
  })

  it("splits over a hub page's tabs: Overview has the header, Computers the rows", async () => {
    computersByHub = { 'hub-b': [makeComputer()] }
    await act(async () => {
      render(
        <ComputerActionsProvider>
          {card('hub-b', 'Hub B', false, null, 'hub')}
        </ComputerActionsProvider>
      )
    })
    expect(screen.getByTestId('hub-row-remote')).toBeDefined()
    expect(screen.queryByTestId('computers-table')).toBeNull()
    cleanup()
    await act(async () => {
      render(
        <ComputerActionsProvider>
          {card('hub-b', 'Hub B', false, null, 'computers')}
        </ComputerActionsProvider>
      )
    })
    expect(screen.queryByTestId('hub-row-remote')).toBeNull()
    await waitFor(() => expect(screen.getAllByTestId('computer-row').length).toBe(1))
    expect(screen.getByTestId('computer-refresh')).toBeDefined()
    expect(screen.getByTestId('computer-add-open')).toBeDefined()
  })

  it("opens a computer's own Settings page from its row", async () => {
    computersByHub = { 'hub-b': [makeComputer({ id: 'r-2', name: 'linux-box' })] }
    await renderRemote()
    fireEvent.click(screen.getByTestId('computer-open'))
    expect(useSettingsViewStore.getState().route).toEqual({
      kind: 'computer',
      hubId: 'hub-b',
      computerId: 'r-2',
      tab: 'general'
    })
  })

  it('fires the delete mutation after confirming', async () => {
    computersByHub = { local: [makeComputer()] }
    await renderLocal()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-delete'))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    })
    expect(deleteSpy).toHaveBeenCalledWith({ computerId: 'r-1' })
  })

  it('disables a computer, and enables a disabled one', async () => {
    computersByHub = {
      local: [
        makeComputer({ id: 'r-on', name: 'on-box' }),
        makeComputer({ id: 'r-off', name: 'off-box', disabledAt: 5 })
      ]
    }
    await renderLocal()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-disable'))
    })
    expect(setDisabledSpy).toHaveBeenCalledWith({ computerId: 'r-on', disabled: true }, 'local')
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-enable'))
    })
    expect(setDisabledSpy).toHaveBeenCalledWith({ computerId: 'r-off', disabled: false }, 'local')
  })

  // Renaming used to hide behind a click on the bare name, with nothing saying the
  // name was clickable. A Rename action sits with the others now.
  it('renames a computer from its Rename action, against its own hub', async () => {
    computersByHub = { 'hub-b': [makeComputer({ id: 'r-1', name: 'mac-studio' })] }
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-rename'))
    })
    const input = screen.getByTestId('computer-rename-input') as HTMLInputElement
    expect(input.value).toBe('mac-studio')
    await act(async () => {
      fireEvent.change(input, { target: { value: 'studio-2' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    expect(renameSpy).toHaveBeenCalledWith({ computerId: 'r-1', name: 'studio-2' }, 'hub-b')
    expect(screen.queryByTestId('computer-rename-input')).toBeNull()
  })

  it('still renames by clicking the name, which shows a pencil', async () => {
    computersByHub = { 'hub-b': [makeComputer({ id: 'r-1', name: 'mac-studio' })] }
    await renderRemote()
    const name = screen.getByTestId('computer-name')
    expect(name.querySelector('[data-testid="computer-name-pencil"]')).not.toBeNull()
    await act(async () => {
      fireEvent.click(name)
    })
    const input = screen.getByTestId('computer-rename-input') as HTMLInputElement
    await act(async () => {
      fireEvent.change(input, { target: { value: 'renamed' } })
      fireEvent.blur(input)
    })
    expect(renameSpy).toHaveBeenCalledWith({ computerId: 'r-1', name: 'renamed' }, 'hub-b')
  })

  it('Escape cancels a rename without saving', async () => {
    computersByHub = { 'hub-b': [makeComputer({ id: 'r-1', name: 'mac-studio' })] }
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-rename'))
    })
    const input = screen.getByTestId('computer-rename-input')
    await act(async () => {
      fireEvent.change(input, { target: { value: 'nope' } })
      fireEvent.keyDown(input, { key: 'Escape' })
    })
    expect(screen.queryByTestId('computer-rename-input')).toBeNull()
    expect(renameSpy).not.toHaveBeenCalled()
  })

  it("offers no rename for the local hub's own computer, which that hub finds by name", async () => {
    computersByHub = {
      local: [
        makeComputer({ id: 'r-local', name: 'local-computer' }),
        makeComputer({ id: 'r-legacy', name: 'old-box' })
      ]
    }
    await renderLocal()
    expect(screen.getAllByTestId('computer-rename').length).toBe(1)
    expect(screen.getAllByTestId('computer-name').length).toBe(1)
  })

  it("marks this app's own computer on a remote hub, from where main says it joined", async () => {
    localComputerHubs = { 'hub-b': { state: 'joined', computerId: 'r-mine', error: null } }
    computersByHub = {
      'hub-b': [
        makeComputer({ id: 'r-mine', name: 'my-laptop' }),
        makeComputer({ id: 'r-other', name: 'vps-1' })
      ]
    }
    await renderRemote()
    await waitFor(() => expect(screen.getAllByTestId('computer-own').length).toBe(1))
    expect(screen.getAllByTestId('computer-delete').length).toBe(1)
  })

  it('says why this computer could not join a remote hub', async () => {
    localComputerHubs = {
      'hub-b': { state: 'failed', computerId: null, error: 'sign in to this hub to let it join' }
    }
    computersByHub = { 'hub-b': [makeComputer({ id: 'r-other', name: 'vps-1' })] }
    await renderRemote()
    await waitFor(() =>
      expect(screen.getByTestId('computer-own-join-failed').textContent).toContain(
        'sign in to this hub'
      )
    )
  })

  it("on a remote hub, this app's own computer can be disabled but not deleted", async () => {
    computersByHub = {
      'hub-b': [
        makeComputer({ id: 'r-mine', name: 'my-laptop' }),
        makeComputer({ id: 'r-other', name: 'vps-1' })
      ]
    }
    await act(async () => {
      render(
        <ComputerActionsProvider>{card('hub-b', 'Hub B', false, 'r-mine')}</ComputerActionsProvider>
      )
    })
    expect(screen.getAllByTestId('computer-disable').length).toBe(2)
    expect(screen.getAllByTestId('computer-delete').length).toBe(1)
  })

  // --- the heading: names the rows, and names each NOT-a-list state -----------

  it('says none are enrolled only when the hub actually answered', async () => {
    // A REMOTE hub, deliberately: an empty LOCAL hub is not empty on screen — it
    // still shows the "local computer not running" leaf, so "none enrolled" beside a
    // visible row would contradict it.
    computersByHub = { 'hub-b': [] }
    await act(async () => {
      render(<ComputerActionsProvider>{card('hub-b', 'Hub B', false)}</ComputerActionsProvider>)
    })
    expect(screen.getByTestId('hub-computers-summary').textContent).toBe('none enrolled')
  })

  it('does not say “none enrolled” on a local hub that is showing its missing computer', async () => {
    computersByHub = { local: [] }
    await renderLocal()
    expect(screen.getByTestId('computer-local-missing')).toBeDefined()
    expect(screen.queryByTestId('hub-computers-summary')).toBeNull()
  })

  it('never claims an unreachable hub has no computers', async () => {
    // "none enrolled" is a claim about the hub's CONFIGURATION. Saying it when the
    // request failed reports a transport problem as a settings fact.
    queryState = 'error'
    computersByHub = { local: [] }
    await renderLocal()
    expect(screen.getByTestId('hub-computers-summary').textContent).toBe('could not reach this hub')
  })

  it('adds no note once the rows themselves are on screen', async () => {
    // A count beside the heading would restate what is already visible.
    computersByHub = {
      'hub-b': [makeComputer(), makeComputer({ id: 'r-2', name: 'linux-box', connected: false })]
    }
    await renderRemote()
    expect(screen.queryByTestId('hub-computers-summary')).toBeNull()
    expect(screen.getByText('Computers')).toBeDefined()
  })

  // --- placement: the hub header stays the HUB's ------------------------------

  it('keeps computer content out of the hub’s own header row', async () => {
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    const header = screen.getByTestId('hub-row-local')
    // The hub header carries the hub's identity and controls, and nothing else — a
    // computer count beside the hub's address reads as a property of the hub.
    expect(header.contains(screen.getByTestId('hub-identity'))).toBe(true)
    expect(header.contains(screen.getByTestId('hub-status-slot'))).toBe(true)
    expect(header.contains(screen.getByTestId('hub-more'))).toBe(true)
    expect(header.contains(screen.getByTestId('computers-table'))).toBe(false)
  })

  it('hangs enroll off the rail as the LAST leaf, below every computer', async () => {
    computersByHub = { 'hub-b': [makeComputer()] }
    await renderRemote()
    const rows = Array.from(screen.getByTestId('computers-table').querySelectorAll('tbody > tr'))
    const addRow = screen.getByTestId('computer-add-row')
    expect(rows.at(-1)).toBe(addRow)
    expect(addRow.contains(screen.getByTestId('computer-add-open'))).toBe(true)
  })

  it('still offers enroll on a hub with no computers at all', async () => {
    // The rail is the only thing in the body then — losing the add leaf with the
    // list would leave an empty hub with no way to fill it.
    computersByHub = { 'hub-b': [] }
    await act(async () => {
      render(<ComputerActionsProvider>{card('hub-b', 'Hub B', false)}</ComputerActionsProvider>)
    })
    expect(screen.queryAllByTestId('computer-row').length).toBe(0)
    expect(screen.getByTestId('computer-add-open')).toBeDefined()
  })

  it('merges status and last-seen into one field', async () => {
    // They were two columns, and a connected computer read "Connected" in both.
    computersByHub = {
      local: [makeComputer({ connected: false, lastSeenAt: null, name: 'never-seen' })]
    }
    await renderLocal()
    expect(screen.getByText(/Never connected/)).toBeDefined()
  })

  // --- two hubs: actions cannot leak across the boundary ---------------------

  it('mints against the hub whose block was used', async () => {
    computersByHub = { local: [], 'hub-b': [] }
    await renderTwoHubs()
    // Only Hub B offers enrollment — the local card has no add leaf at all, which
    // is itself the assertion that a mint cannot be aimed at the local hub.
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add'))
    })
    expect(remoteMintSpy).toHaveBeenCalled()
    expect(mintSpy).not.toHaveBeenCalled()
    // The dialog names the hub, so a pasted token is never attributed to the wrong one.
    await waitFor(() => {
      expect(screen.getByTestId('computer-minted-hub').textContent).toContain('Hub B')
    })
  })

  it('deletes a remote row against the REMOTE hub, with that row’s id', async () => {
    computersByHub = {
      local: [makeComputer({ id: 'r-1', name: 'mac-studio' })],
      'hub-b': [makeComputer({ id: 'r-remote', name: 'vps-1' })]
    }
    await renderTwoHubs()
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('computer-delete')[1]!)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    })
    expect(remoteDeleteSpy).toHaveBeenCalledWith({ computerId: 'r-remote' })
    expect(deleteSpy).not.toHaveBeenCalled()
  })

  // The app's filesystem work runs on the computer that owns the workspace, so a
  // folder outside these roots is one the UI genuinely cannot open. Offered for
  // EVERY computer, local included — the local computer's default jail is only $HOME,
  // and a project on an external drive would otherwise be unreachable with no
  // way to say so.
  // The marker is deliberately quiet: nothing at all when the computer can do git
  // work, because a row per computer saying "fine" is noise. It appears only when
  // there is something an operator can act on.
  it('offers the allowed-folders editor on every computer row', async () => {
    computersByHub = {
      local: [
        makeComputer({ id: 'r-1', name: 'local-computer' }),
        makeComputer({ id: 'r-2', name: 'other' })
      ]
    }
    await renderLocal()
    expect(screen.getAllByTestId('computer-edit-roots')).toHaveLength(2)
  })

  // The dialog is a SINGLE instance living outside any hub's scope, so it is
  // handed thunks bound to the asking hub's client. Without that, editing a
  // remote computer's jail would read and write the local hub's.
  it('reads and writes a remote computer’s folders against that computer’s own hub', async () => {
    computersByHub = {
      local: [makeComputer({ id: 'r-1', name: 'mac-studio' })],
      'hub-b': [makeComputer({ id: 'r-remote', name: 'vps-1' })]
    }
    await renderTwoHubs()
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('computer-edit-roots')[1]!)
    })
    await waitFor(() => {
      expect(editRootsSpy).toHaveBeenCalledWith({
        op: 'load',
        hub: 'hub-b',
        computerId: 'r-remote'
      })
    })

    await act(async () => {
      fireEvent.change(screen.getByTestId('computer-roots-input'), {
        target: { value: '/srv/projects' }
      })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-roots-save'))
    })

    expect(editRootsSpy).toHaveBeenCalledWith({
      op: 'save',
      hub: 'hub-b',
      computerId: 'r-remote',
      roots: ['/home/kalle', '/srv/projects']
    })
  })

  // A loopback token cannot be used by a computer on another machine. Minting can't
  // refuse (the co-located case is the norm), so the dialog must say so.
  it('warns when the minted token targets loopback', async () => {
    computersByHub = { 'hub-lo': [] }
    await renderRemote('hub-lo', 'Loopback hub')
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('computer-token-loopback-warning')).toBeDefined()
    })
  })

  it('does NOT warn when the minted token targets a public address', async () => {
    computersByHub = { 'hub-b': [] }
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add-open'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-add'))
    })
    await waitFor(() => expect(screen.getByTestId('computer-minted-token')).toBeDefined())
    expect(screen.queryByTestId('computer-token-loopback-warning')).toBeNull()
  })

  // --- local computer: restart / start ----------------------------------------
  //
  // The local computer is the app's own supervised child, so it is the ONE row this
  // client can act on as a process. These pin that boundary: the affordance must
  // never appear on a computer we cannot actually control.

  it('offers restart on the local hub’s local-computer row only', async () => {
    computersByHub = {
      local: [makeComputer({ id: 'r-local', name: 'local-computer' }), makeComputer()]
    }
    await renderLocal()
    expect(screen.getAllByTestId('computer-row').length).toBe(2)
    expect(screen.getAllByTestId('computer-local-restart').length).toBe(1)
    expect(screen.queryByTestId('computer-local-missing')).toBeNull()
  })

  it('does NOT offer restart for a REMOTE hub’s own local-computer', async () => {
    // Both hubs have a computer by that name — only the one on OUR machine is a
    // process this app can cycle. Restarting the other is not ours to do.
    computersByHub = {
      local: [makeComputer({ id: 'r-local', name: 'local-computer' })],
      'hub-b': [makeComputer({ id: 'r-remote-local', name: 'local-computer' })]
    }
    await renderTwoHubs()
    expect(screen.getAllByTestId('computer-row').length).toBe(2)
    expect(screen.getAllByTestId('computer-local-restart').length).toBe(1)
  })

  it('restarts only after the confirm, since it kills every terminal on the machine', async () => {
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-local-restart'))
    })
    expect(restartLocalComputerSpy).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-local-restart-confirm'))
    })
    expect(restartLocalComputerSpy).toHaveBeenCalledTimes(1)
  })

  it('offers Start when the local hub has no local computer at all', async () => {
    // The boot-time join-token mint failed → nothing on this machine can execute,
    // and there is no row to hang a restart on. Starting destroys nothing, so it
    // skips the confirm.
    computersByHub = { local: [makeComputer()] }
    await renderLocal()
    expect(screen.getByTestId('computer-local-missing')).toBeDefined()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-local-start'))
    })
    expect(restartLocalComputerSpy).toHaveBeenCalledTimes(1)
  })

  // #165: a computer whose node-pty cannot load dies ~100ms after every spawn. The
  // row said only "Not running" while the cause sat in a boot log nobody reads.
  it('names why the local computer is not running when it crashed at startup', async () => {
    localComputerStatus = {
      running: false,
      stalled: 'backoff-exhausted',
      lastExit: {
        code: 1,
        signal: null,
        at: 1,
        reason: "Error: Failed to load native module: pty.node — version `GLIBC_2.42' not found"
      },
      unspawnedReason: null
    }
    computersByHub = { local: [] }
    await renderLocal()
    await waitFor(() =>
      expect(screen.getByTestId('computer-local-failure').textContent).toContain(
        "version `GLIBC_2.42' not found"
      )
    )
    // Supervision gave up — a stronger claim than "not running".
    expect(screen.getByTestId('computer-local-missing').textContent).toContain('Failed')
  })

  it('names why the local computer was never started', async () => {
    localComputerStatus = {
      running: false,
      stalled: null,
      lastExit: null,
      unspawnedReason: 'Could not enroll — the local hub refused to mint a join token.'
    }
    computersByHub = { local: [] }
    await renderLocal()
    await waitFor(() =>
      expect(screen.getByTestId('computer-local-failure').textContent).toContain(
        'refused to mint a join token'
      )
    )
  })

  it('shows no failure when the supervisor knows of none', async () => {
    computersByHub = { local: [] }
    await renderLocal()
    expect(screen.getByTestId('computer-local-missing')).toBeDefined()
    expect(screen.queryByTestId('computer-local-failure')).toBeNull()
    expect(screen.getByTestId('computer-local-missing').textContent).toContain('Not running')
  })

  it('never claims a REMOTE hub is missing its local computer', async () => {
    computersByHub = { local: [], 'hub-b': [] }
    await renderTwoHubs()
    expect(screen.getAllByTestId('computer-local-missing').length).toBe(1)
  })

  // --- the local hub is not an enrollment target ------------------------------

  it('offers no enrollment on the local hub at all', async () => {
    // A token minted here would carry a loopback dial address: redeemable only by
    // something already on this machine, where a computer already exists.
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    expect(screen.queryByTestId('computer-add-open')).toBeNull()
    expect(screen.queryByTestId('computer-add-row')).toBeNull()
  })

  it('terminates the rail on the last computer when there is no add leaf', async () => {
    // The elbow has to move with the last leaf, or the connector runs past the
    // final row into empty space.
    computersByHub = {
      local: [
        makeComputer({ id: 'r-local', name: 'local-computer' }),
        makeComputer({ id: 'r-2', name: 'other' })
      ]
    }
    await renderLocal()
    const rows = Array.from(screen.getByTestId('computers-table').querySelectorAll('tbody > tr'))
    expect(rows.length).toBe(2)
    expect(rows.at(-1)).toBe(screen.getAllByTestId('computer-row').at(-1))
  })

  it('drops the list chrome on a one-computer hub', async () => {
    // Rail, plural heading and refresh-the-LIST all presuppose more than one
    // computer. The local hub has exactly one, forever.
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    expect(screen.queryByText('Computers')).toBeNull()
    expect(screen.queryByTestId('computer-refresh')).toBeNull()
  })

  it('derives the row geometry FROM the header, not in parallel with it', async () => {
    // The two rows are different mechanisms — a flex header over a fixed-layout
    // table — so nothing makes them agree except these widths matching. Compare
    // them directly rather than asserting each against a remembered number, and
    // assert the header carries NO gap: a gap between flex slots has no
    // counterpart in table cells, so it silently offsets every column.
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()

    const header = screen.getByTestId('hub-row-local')
    expect(header.className).not.toMatch(/\bgap-/)
    const widthOf = (el: Element): string =>
      (el.className.match(/\bw-(?:\d+|full|auto)\b/) ?? ['(auto)'])[0]

    // Trailing slots of the header: status, primary, refresh + more.
    const headerSlots = Array.from(header.children).slice(1).map(widthOf)
    // Trailing cells of the row: status, then ONE action column spanning the
    // header's primary + more slots (so its icons end where `⋯` does).
    const rowCells = Array.from(screen.getByTestId('computer-row').querySelectorAll('td'))
    const rowTrailing = rowCells.slice(-2).map(widthOf)
    const units = (w: string): number => Number(w.slice(2))

    expect(rowTrailing[0]).toBe(headerSlots[0])
    expect(units(rowTrailing[1]!)).toBe(units(headerSlots[1]!) + units(headerSlots[2]!))
    // ...and the leading cell matches the star button's footprint (icon-sm = size-8).
    expect(widthOf(rowCells[0]!)).toBe('w-8')
  })

  it('gives a computer row the same column geometry as the hub header above it', async () => {
    // The header reserves w-8 (star) … w-32 (status) w-24 (primary) w-16 (refresh + more).
    // A row that does not mirror those widths puts its status and its action under
    // nothing in particular, which is what "the rows don't line up" looks like.
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    const cells = Array.from(screen.getByTestId('computer-row').querySelectorAll('td'))
    const cls = cells.map((c) => c.className)
    // Four cells: leading marker, name, status, actions.
    expect(cells.length).toBe(4)
    expect(cls[0]).toContain('w-8') // leading marker == the star's footprint
    expect(cls[1]).toContain('pl-2') // name starts where the hub's name starts
    expect(cls[2]).toContain('w-32') // status column == the header's status slot
    expect(cls[3]).toContain('w-40') // actions == primary (w-24) + refresh/`⋯` (w-16)
  })

  it('keeps the list chrome on a hub that can hold several computers', async () => {
    computersByHub = { 'hub-b': [makeComputer()] }
    await renderRemote()
    expect(screen.getByText('Computers')).toBeDefined()
    // Refreshing the list is a card-wide action: it sits in the hub's header, by `⋯`.
    expect(
      screen.getByTestId('hub-row-remote').contains(screen.getByTestId('computer-refresh'))
    ).toBe(true)
    // Identical geometry to the local card's row — the rail simply fills the
    // leading cell the marker fills there.
    const cells = screen.getByTestId('computer-row').querySelectorAll('td')
    expect(cells.length).toBe(4)
  })

  it('puts an in-flight upgrade in the status column, not in the meta line', async () => {
    computersByHub = {
      local: [
        makeComputer({
          usable: true,
          upgradeStatus: {
            phase: 'restarting',
            target: '0.37.0',
            currentVersion: '0.36.4',
            hostVersion: '0.37.0',
            updatedAt: 'x'
          }
        })
      ]
    }
    await renderLocal()
    const cells = screen.getByTestId('computer-row').querySelectorAll('td')
    expect(cells[2]!.textContent).toBe('UpgradingRestarting into 0.37.0')
    expect(cells[1]!.textContent).not.toMatch(/Upgrade/)
  })

  it('says nothing about an upgrade that is done', async () => {
    computersByHub = {
      local: [
        makeComputer({
          usable: true,
          capabilities: ['pty', 'git', 'fs', 'proc'],
          upgradeStatus: {
            phase: 'connected',
            currentVersion: '0.37.0',
            hostVersion: '0.37.0',
            updatedAt: 'x'
          }
        })
      ]
    }
    await renderLocal()
    const cells = screen.getByTestId('computer-row').querySelectorAll('td')
    expect(cells[1]!.textContent).toBe('mac-studiodarwin-arm64')
    expect(cells[2]!.textContent).toBe('Connected')
  })

  it('lists capabilities only where they differ from the standard set', async () => {
    computersByHub = { local: [makeComputer({ capabilities: ['pty', 'git'] })] }
    await renderLocal()
    expect(screen.getByTestId('computer-capabilities').textContent).toBe('no fs, proc')
  })

  it('still names an unreachable one-computer hub, with no heading to hang it on', async () => {
    queryState = 'error'
    computersByHub = { local: [] }
    await renderLocal()
    expect(screen.getByTestId('hub-computers-summary').textContent).toBe('could not reach this hub')
  })

  it('does not let the local computer be deleted or disabled on the local hub', async () => {
    // Nothing on this machine could execute without it.
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    expect(screen.getAllByTestId('computer-row').length).toBe(1)
    expect(screen.queryByTestId('computer-delete')).toBeNull()
    expect(screen.queryByTestId('computer-disable')).toBeNull()
    // The action it DOES keep is the process one.
    expect(screen.getByTestId('computer-local-restart')).toBeDefined()
  })

  it('still deletes a non-local computer enrolled on the local hub', async () => {
    // Installs that enrolled one before the local hub stopped offering enrollment
    // must keep a way to remove it.
    computersByHub = {
      local: [
        makeComputer({ id: 'r-local', name: 'local-computer' }),
        makeComputer({ id: 'r-legacy', name: 'old-box' })
      ]
    }
    await renderLocal()
    const deletes = screen.getAllByTestId('computer-delete')
    expect(deletes.length).toBe(1)
    await act(async () => {
      fireEvent.click(deletes[0]!)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    })
    expect(deleteSpy).toHaveBeenCalledWith({ computerId: 'r-legacy' })
  })

  // --- loading + refresh ------------------------------------------------------

  it('does not flash “not running” before the query settles', async () => {
    queryState = 'loading'
    computersByHub = { local: [] }
    await renderLocal()
    expect(screen.queryByTestId('computer-local-missing')).toBeNull()
  })

  it('shows skeleton leaves on first load, not a word', async () => {
    // The rail keeps its shape while the answer is in flight, so the section does
    // not jump when the rows arrive.
    queryState = 'loading'
    computersByHub = { 'hub-b': [] }
    await renderRemote()
    expect(screen.getAllByTestId('computer-row-skeleton').length).toBeGreaterThan(0)
    expect(screen.queryByTestId('hub-computers-summary')).toBeNull()
    // Enroll stays reachable — waiting on a list is no reason to block adding to it.
    expect(screen.getByTestId('computer-add-open')).toBeDefined()
  })

  it('drops the skeleton once rows are in', async () => {
    computersByHub = { local: [makeComputer({ id: 'r-local', name: 'local-computer' })] }
    await renderLocal()
    expect(screen.queryByTestId('computer-row-skeleton')).toBeNull()
    expect(screen.getAllByTestId('computer-row').length).toBe(1)
  })

  it('re-checks connection status on demand', async () => {
    // `computers.list` does not poll, so a computer that reconnected looks identical to
    // one still down until something invalidates the query.
    computersByHub = { 'hub-b': [makeComputer()] }
    await renderRemote()
    await act(async () => {
      fireEvent.click(screen.getByTestId('computer-refresh'))
    })
    expect(refetchSpy).toHaveBeenCalledWith('hub-b')
  })

  it('refreshes only its OWN hub', async () => {
    computersByHub = { 'hub-b': [makeComputer()], 'hub-lo': [makeComputer({ id: 'r-2' })] }
    await renderTwoRemotes()
    const buttons = screen.getAllByTestId('computer-refresh')
    expect(buttons.length).toBe(2)
    await act(async () => {
      fireEvent.click(buttons[1]!)
    })
    // Each card holds its own query, so a refresh cannot fan out to a hub the user
    // did not ask about.
    expect(refetchSpy).toHaveBeenCalledTimes(1)
    expect(refetchSpy).toHaveBeenCalledWith('hub-lo')
  })

  it('disables refresh while a fetch is already in flight', async () => {
    queryState = 'loading'
    computersByHub = { 'hub-b': [] }
    await renderRemote()
    expect(screen.getByTestId('computer-refresh').hasAttribute('disabled')).toBe(true)
  })
})

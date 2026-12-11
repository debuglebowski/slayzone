import { apiGet, apiPost, apiDelete } from '../../api'
import { printTasks, resolveId, type TaskRow } from './_shared'

export interface BlockersOpts {
  add?: string[]
  remove?: string[]
  set?: string[]
  clear?: boolean
  /** What the added links wait for (default: the blocker done). */
  until?: string
  /** Unblocked by the first blocker there (`any`), or once all got there (`all`). */
  any?: boolean
  all?: boolean
  json?: boolean
}

type BlockerRow = TaskRow & {
  wait_state?: string | null
  met_at?: number | null
  blocker_match?: string | null
}

export async function blockersAction(
  taskId: string | undefined,
  opts: BlockersOpts
): Promise<void> {
  taskId = await resolveId(taskId)
  const path = `/api/tasks/${encodeURIComponent(taskId)}/blockers`

  // The REST routes own id-prefix resolution (of both the task and each blocker
  // ref), self-block rejection, the mutation, the renderer ping, and returning
  // the resulting blocker list. Exactly one of add/set/remove/clear is a write.
  if (opts.any && opts.all) {
    console.error('Use one of --any, --all.')
    process.exit(1)
  }
  const match = opts.any ? { match: 'any' } : opts.all ? { match: 'all' } : {}
  let blockers: BlockerRow[]
  if (opts.set) {
    ;({ data: blockers } = await apiPost<{ ok: true; data: BlockerRow[] }>(path, {
      set: opts.set,
      ...(opts.until ? { until: opts.until } : {}),
      ...match
    }))
  } else if (opts.add) {
    ;({ data: blockers } = await apiPost<{ ok: true; data: BlockerRow[] }>(path, {
      add: opts.add,
      ...(opts.until ? { until: opts.until } : {}),
      ...match
    }))
  } else if (opts.remove) {
    ;({ data: blockers } = await apiDelete<{ ok: true; data: BlockerRow[] }>(path, {
      remove: opts.remove
    }))
  } else if (opts.clear) {
    ;({ data: blockers } = await apiDelete<{ ok: true; data: BlockerRow[] }>(path, { clear: true }))
  } else {
    ;({ data: blockers } = await apiGet<{ ok: true; data: BlockerRow[] }>(path))
  }

  if (opts.json) {
    console.log(JSON.stringify(blockers, null, 2))
  } else if (blockers.length > 0) {
    printTasks(blockers)
    // Each link waits for a state of its blocker and clears itself then.
    if (blockers.length > 1)
      console.log(
        blockers[0].blocker_match === 'any'
          ? '  Unblocked by the first one to get there.'
          : '  Unblocked once all got there.'
      )
    for (const b of blockers) {
      const waits = b.wait_state ? describeWait(b.wait_state) : 'done'
      console.log(
        `  ${b.id.slice(0, 8)}: until ${waits}${b.met_at ? ' — got there, no longer blocks' : ''}`
      )
    }
  } else {
    console.log('No blockers.')
  }
}

/** A stored link state in short: `agent:stopped`, `status:review`, `category:completed`. */
function describeWait(raw: string): string {
  try {
    const state = JSON.parse(raw) as {
      kind: string
      status?: string
      category?: string
      agent?: string
    }
    return `${state.kind}:${state.status ?? state.category ?? state.agent}`
  } catch {
    return raw
  }
}

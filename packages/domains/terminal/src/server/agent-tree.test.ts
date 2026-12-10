/**
 * Unit tests for the claude agent TREE state ladder (`agent-tree.ts`).
 *
 * Pure model, no PTY/DB — asserts the priority that the whole design rests on:
 *   awaiting the user > main loop working > background helpers > nothing
 *
 * The bug these lock down: a claude session is one main loop + N CONCURRENT
 * background subagents sharing one PTY and one hook context, so a helper's
 * `PreToolUse` used to assert "the agent is working" over a main loop parked on an
 * unanswered question (measured live: 37 min of green spinner on a task that was
 * waiting for the user, amber cue wiped).
 *
 * Run: pnpm exec tsx packages/domains/terminal/src/server/agent-tree.test.ts
 */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import {
  applyAgentHook,
  applyBackgroundJobHook,
  backgroundServersOf,
  backgroundWorkDetailOf,
  createAgentTree,
  noteBackgroundJobPorts,
  resolveState,
  dropBackgroundJobs,
  subagentIdOf,
  agentHookSignalOf,
  waitingOnOf
} from './agent-tree'
import type { AgentTree } from './agent-tree'

const SUB = 'a283110c20b8651d8'
const SUB2 = 'a9c6c3878eac7195d'

/** Main-loop hook (no agent_id). */
const main = (
  tree: AgentTree,
  hookEvent: string,
  toolName?: string
): ReturnType<typeof applyAgentHook> => applyAgentHook(tree, { hookEvent, toolName })

/** Background-subagent hook (agent_id present). */
const sub = (
  tree: AgentTree,
  hookEvent: string,
  subagentId = SUB,
  toolName?: string
): ReturnType<typeof applyAgentHook> => applyAgentHook(tree, { hookEvent, toolName, subagentId })

// --- agent-tree: state ladder ---

test('subagentIdOf discriminates main-loop from subagent payloads', () => {
  assert.equal(subagentIdOf({ tool_name: 'Bash' }), undefined)
  assert.equal(subagentIdOf({ tool_name: 'Bash', agent_id: SUB }), SUB)
  assert.equal(subagentIdOf({ agent_id: '' }), undefined)
  assert.equal(subagentIdOf(undefined), undefined)
})

test('fresh tree is idle', () => {
  assert.equal(resolveState(createAgentTree()), 'idle')
})

test('main turn: prompt → running, Stop → idle', () => {
  const t = createAgentTree()
  assert.equal(main(t, 'UserPromptSubmit'), 'running')
  assert.equal(main(t, 'PreToolUse', 'Bash'), 'running')
  assert.equal(main(t, 'PostToolUse', 'Bash'), null) // mid-turn no-op (no flicker)
  assert.equal(main(t, 'Stop'), 'idle')
})

test('blocking tool parks the main loop and latches awaitingUser', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(main(t, 'PreToolUse', 'AskUserQuestion'), 'idle')
  assert.equal(t.awaitingUser, true)
  assert.equal(t.mainWorking, false)
  assert.equal(main(t, 'PreToolUse', 'ExitPlanMode'), 'idle')
  assert.equal(t.awaitingUser, true)
})

test('THE BUG: a helper cannot resume a main loop parked on a question', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  main(t, 'PreToolUse', 'AskUserQuestion')
  // Helper churns away for the whole time the user is thinking.
  assert.equal(sub(t, 'PreToolUse', SUB, 'Bash'), 'idle')
  assert.equal(sub(t, 'PostToolUse', SUB, 'Bash'), 'idle')
  assert.equal(sub(t, 'PreToolUse', SUB2, 'Read'), 'idle')
  // Latch survives untouched → hibernation gate still knows not to kill it.
  assert.equal(t.awaitingUser, true)
  // Helpers are still tracked, they just don't get to speak for the main loop.
  assert.equal(t.subagents.size, 2)
})

test('answering resumes running even with helpers still in flight', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  sub(t, 'PreToolUse', SUB, 'Bash')
  main(t, 'PreToolUse', 'AskUserQuestion')
  assert.equal(resolveState(t), 'idle')
  // A blocking tool's PostToolUse only fires on accept/answer — the sole proof.
  assert.equal(main(t, 'PostToolUse', 'AskUserQuestion'), 'running')
  assert.equal(t.awaitingUser, false)
})

test('reject/Esc: no PostToolUse ever arrives → stays parked', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  main(t, 'PreToolUse', 'ExitPlanMode')
  assert.equal(resolveState(t), 'idle')
  assert.equal(t.awaitingUser, true)
  // Replying by typing instead resumes it.
  assert.equal(main(t, 'UserPromptSubmit'), 'running')
  assert.equal(t.awaitingUser, false)
})

test('helper work while the main loop works → running (no downgrade)', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(sub(t, 'PreToolUse', SUB, 'Bash'), 'running')
  assert.equal(sub(t, 'SubagentStop', SUB), 'running')
})

test('turn ends with helpers alive → background, draining to idle', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  sub(t, 'PreToolUse', SUB, 'Bash')
  sub(t, 'PreToolUse', SUB2, 'Read')
  assert.equal(main(t, 'Stop'), 'background')
  assert.equal(sub(t, 'SubagentStop', SUB), 'background') // one left
  assert.equal(sub(t, 'SubagentStop', SUB2), 'idle') // last one out
})

test('SubagentStop for an unknown id is harmless (no negative count)', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  main(t, 'Stop')
  assert.equal(sub(t, 'SubagentStop', 'never-seen'), 'idle')
  assert.equal(t.subagents.size, 0)
})

test('repeat hooks from one helper do not double-count it', () => {
  const t = createAgentTree()
  main(t, 'Stop')
  sub(t, 'PreToolUse', SUB, 'Bash')
  sub(t, 'PreToolUse', SUB, 'Read')
  sub(t, 'PostToolUse', SUB, 'Read')
  assert.equal(t.subagents.size, 1)
  assert.equal(sub(t, 'SubagentStop', SUB), 'idle')
})

test('main loop resuming outranks background helpers', () => {
  const t = createAgentTree()
  sub(t, 'PreToolUse', SUB, 'Bash')
  main(t, 'Stop')
  assert.equal(resolveState(t), 'background')
  assert.equal(main(t, 'PreToolUse', 'Read'), 'running')
})

test('Notification ends the working stretch without latching awaitingUser', () => {
  // Its dominant subtype is idle_prompt (waiting for the NEXT instruction) —
  // exactly the stale case idle-close SHOULD still be allowed to hibernate.
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(main(t, 'Notification'), 'idle')
  assert.equal(t.awaitingUser, false)
})

test('SessionStart / PreCompact / unknown → no state opinion', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(main(t, 'SessionStart'), null)
  assert.equal(main(t, 'PreCompact'), null)
  assert.equal(main(t, 'WhoKnows'), null)
  assert.equal(resolveState(t), 'running') // untouched
})

test('SessionEnd clears the turn and reports remaining helpers', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(main(t, 'SessionEnd'), 'idle')
  sub(t, 'PreToolUse', SUB, 'Bash')
  assert.equal(main(t, 'SessionEnd'), 'background')
})

// --- agent-tree: background jobs (Bash run_in_background / Monitor) ---

// Payload shapes copied from live claude 2.1.311 hooks (dev-hub diagnostics).
const bgBashPost = (id: string, command = 'sleep 300') => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'Bash',
  tool_input: { command, run_in_background: true },
  tool_response: {
    stdout: '',
    stderr: '',
    interrupted: false,
    backgroundTaskId: id
  }
})
const monitorPost = (id: string, command = 'tail -f log') => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'Monitor',
  tool_input: { command, description: 'x', timeout_ms: 60000 },
  tool_response: { taskId: id, timeoutMs: 60000, persistent: false }
})
const taskStopPost = (id: string) => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'TaskStop',
  tool_input: { task_id: id },
  tool_response: {
    message: 'Successfully stopped task',
    task_id: id,
    task_type: 'local_bash'
  }
})

test('explicit run_in_background Bash registers a shell job', () => {
  const t = createAgentTree()
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('bg7siv1aw')), true)
  assert.deepEqual(
    [...t.backgroundJobs.values()],
    [{ id: 'bg7siv1aw', kind: 'shell', command: 'sleep 300' }]
  )
})

test('a foreground Bash auto-backgrounded on timeout registers too', () => {
  const t = createAgentTree()
  const raw = bgBashPost('b9hnjq8y3', 'grep -r x .')
  delete (raw.tool_input as { run_in_background?: boolean }).run_in_background
  ;(raw.tool_response as Record<string, unknown>).timedOutAfterMs = 120000
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', raw), true)
  assert.equal(t.backgroundJobs.get('b9hnjq8y3')?.kind, 'shell')
})

test('Monitor registers a monitor job with its command', () => {
  const t = createAgentTree()
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', monitorPost('b9pbuzi0i')), true)
  assert.deepEqual(t.backgroundJobs.get('b9pbuzi0i'), {
    id: 'b9pbuzi0i',
    kind: 'monitor',
    command: 'tail -f log'
  })
})

test('a plain foreground Bash / PreToolUse / other tools register nothing', () => {
  const t = createAgentTree()
  const fg = {
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
    tool_response: { stdout: '' }
  }
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', fg), false)
  assert.equal(applyBackgroundJobHook(t, 'PreToolUse', bgBashPost('x1')), false)
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', { tool_name: 'Read' }), false)
  assert.equal(applyBackgroundJobHook(t, 'Stop', undefined), false)
  assert.equal(t.backgroundJobs.size, 0)
})

test('TaskStop removes the job by id; unknown id is a no-op', () => {
  const t = createAgentTree()
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('a1'))
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('a2'))
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', taskStopPost('nope')), false)
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', taskStopPost('a1')), true)
  assert.deepEqual([...t.backgroundJobs.keys()], ['a2'])
})

test('legacy KillShell (shell_id) removes the job', () => {
  const t = createAgentTree()
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('a1'))
  const kill = {
    tool_name: 'KillShell',
    tool_input: { shell_id: 'a1' },
    tool_response: {}
  }
  assert.equal(applyBackgroundJobHook(t, 'PostToolUse', kill), true)
  assert.equal(t.backgroundJobs.size, 0)
})

test('a subagent-launched background job is tracked like a main-loop one', () => {
  const t = createAgentTree()
  assert.equal(
    applyBackgroundJobHook(t, 'PostToolUse', {
      ...bgBashPost('s1'),
      agent_id: SUB
    }),
    true
  )
  assert.equal(t.backgroundJobs.size, 1)
})

test('background jobs never change the TerminalState ladder', () => {
  // A long-lived dev server must not hold the session in 'background': the turn
  // ending has to reach 'idle' so the amber "your turn" cue still fires.
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('dev'))
  assert.equal(main(t, 'Stop'), 'idle')
  assert.equal(resolveState(t), 'idle')
})

test('dropBackgroundJobs removes exactly the given ids', () => {
  // The probe result only speaks for the ids it was asked about: a job started
  // while the probe was in flight must survive it.
  const t = createAgentTree()
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('a1'))
  applyBackgroundJobHook(t, 'PostToolUse', monitorPost('m1'))
  assert.equal(dropBackgroundJobs(t, []), false)
  assert.equal(dropBackgroundJobs(t, ['not-tracked']), false)
  assert.equal(dropBackgroundJobs(t, ['a1']), true)
  assert.deepEqual([...t.backgroundJobs.keys()], ['m1'])
})

test('backgroundWorkDetailOf: Monitors not listening, and the subagents in flight', () => {
  const t = createAgentTree()
  assert.deepEqual(backgroundWorkDetailOf(t), {})
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('dev', 'pnpm dev'))
  applyBackgroundJobHook(t, 'PostToolUse', monitorPost('m1'))
  applyBackgroundJobHook(t, 'PostToolUse', monitorPost('m2'))
  sub(t, 'PreToolUse', SUB, 'Read')
  sub(t, 'PreToolUse', SUB2, 'Read')
  assert.deepEqual(backgroundWorkDetailOf(t), { monitors: 2, subagents: 2 })
  // A Monitor listening on a port counts as a dev server, not a monitor.
  noteBackgroundJobPorts(t, [{ id: 'm2', listening: [9000] }])
  sub(t, 'SubagentStop', SUB)
  assert.deepEqual(backgroundWorkDetailOf(t), { monitors: 1, subagents: 1 })
})

test("noteBackgroundJobPorts stores each job's listening ports; servers are the jobs that have any", () => {
  const t = createAgentTree()
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('dev', 'pnpm dev'))
  applyBackgroundJobHook(t, 'PostToolUse', monitorPost('m1'))
  assert.deepEqual(backgroundServersOf(t), [])

  assert.equal(
    noteBackgroundJobPorts(t, [
      { id: 'dev', listening: [5173, 24678] },
      { id: 'm1', listening: [] },
      { id: 'untracked', listening: [80] }
    ]),
    true
  )
  assert.deepEqual(t.backgroundJobs.get('dev')?.listening, [5173, 24678])
  assert.deepEqual(t.backgroundJobs.get('m1')?.listening, [])
  assert.deepEqual(backgroundServersOf(t), [{ jobId: 'dev', ports: [5173, 24678] }])

  // Same ports again: nothing changed.
  assert.equal(noteBackgroundJobPorts(t, [{ id: 'dev', listening: [5173, 24678] }]), false)
  // The server stopped listening but the job lives on.
  assert.equal(noteBackgroundJobPorts(t, [{ id: 'dev', listening: [] }]), true)
  assert.deepEqual(backgroundServersOf(t), [])
})

test('a listening job never changes the TerminalState ladder either', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  applyBackgroundJobHook(t, 'PostToolUse', bgBashPost('dev'))
  noteBackgroundJobPorts(t, [{ id: 'dev', listening: [3000] }])
  assert.equal(main(t, 'Stop'), 'idle')
  assert.equal(resolveState(t), 'idle')
})

// --- agent-tree: waiting-on facts (data only — never part of the ladder) ---

const at = (
  tree: AgentTree,
  hookEvent: string,
  when: number,
  extra: Partial<Parameters<typeof applyAgentHook>[1]> = {}
): ReturnType<typeof applyAgentHook> => applyAgentHook(tree, { hookEvent, at: when, ...extra })

test('agentHookSignalOf lifts tool, subagent, notification type and MCP server from the raw payload', () => {
  assert.deepEqual(
    agentHookSignalOf('PermissionRequest', { tool_name: 'Bash', agent_id: SUB }, 5),
    {
      hookEvent: 'PermissionRequest',
      toolName: 'Bash',
      subagentId: SUB,
      notificationType: undefined,
      mcpServerName: undefined,
      at: 5
    }
  )
  const n = agentHookSignalOf('Notification', { notification_type: 'idle_prompt' }, 6)
  assert.equal(n.notificationType, 'idle_prompt')
  const e = agentHookSignalOf('Elicitation', { mcp_server_name: 'linear' }, 7)
  assert.equal(e.mcpServerName, 'linear')
  assert.equal(agentHookSignalOf('Stop', undefined, 8).toolName, undefined)
})

test('fresh tree waits on nothing', () => {
  assert.equal(waitingOnOf(createAgentTree()), undefined)
})

test('main PermissionRequest records the pending permission without touching the ladder', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  main(t, 'PreToolUse', 'Bash')
  assert.equal(at(t, 'PermissionRequest', 1000, { toolName: 'Bash' }), null)
  assert.equal(t.awaitingUser, false)
  assert.equal(t.mainWorking, true)
  assert.equal(resolveState(t), 'running')
  assert.deepEqual(waitingOnOf(t), { permission: { toolName: 'Bash', since: 1000 } })
})

for (const [event, tool] of [
  ['PostToolUse', 'Bash'],
  ['PostToolUseFailure', 'Bash'],
  ['PreToolUse', 'Read'],
  ['UserPromptSubmit', undefined],
  ['Stop', undefined],
  ['SessionEnd', undefined]
] as const) {
  test(`main ${event} clears a pending permission`, () => {
    const t = createAgentTree()
    main(t, 'UserPromptSubmit')
    at(t, 'PermissionRequest', 1000, { toolName: 'Bash' })
    main(t, event, tool)
    assert.equal(waitingOnOf(t), undefined)
  })
}

test('a later PermissionRequest replaces the earlier one', () => {
  const t = createAgentTree()
  at(t, 'PermissionRequest', 1, { toolName: 'Bash' })
  at(t, 'PermissionRequest', 2, { toolName: 'Edit' })
  assert.deepEqual(waitingOnOf(t)?.permission, { toolName: 'Edit', since: 2 })
})

test('a main PermissionRequest with no tool name still records the prompt', () => {
  const t = createAgentTree()
  at(t, 'PermissionRequest', 3)
  assert.deepEqual(waitingOnOf(t)?.permission, { toolName: null, since: 3 })
})

test('main Notification and subagent hooks do not clear a main permission', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  at(t, 'PermissionRequest', 1, { toolName: 'Bash' })
  at(t, 'Notification', 2, { notificationType: 'permission_prompt' })
  sub(t, 'PreToolUse', SUB, 'Read')
  sub(t, 'PostToolUse', SUB, 'Read')
  sub(t, 'SubagentStop')
  assert.deepEqual(waitingOnOf(t)?.permission, { toolName: 'Bash', since: 1 })
})

test('main Elicitation records the pending elicitation; ElicitationResult clears it', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(at(t, 'Elicitation', 10, { mcpServerName: 'linear' }), null)
  assert.equal(resolveState(t), 'running')
  assert.deepEqual(waitingOnOf(t), { elicitation: { server: 'linear', since: 10 } })
  assert.equal(main(t, 'ElicitationResult'), null)
  assert.equal(waitingOnOf(t), undefined)
})

test('an Elicitation without a server name omits `server`', () => {
  const t = createAgentTree()
  at(t, 'Elicitation', 11)
  assert.deepEqual(waitingOnOf(t), { elicitation: { since: 11 } })
})

for (const [event, tool] of [
  ['PostToolUse', 'mcp__linear__create_issue'],
  ['PostToolUseFailure', 'mcp__linear__create_issue'],
  ['PreToolUse', 'Read'],
  ['UserPromptSubmit', undefined],
  ['Stop', undefined],
  ['SessionEnd', undefined]
] as const) {
  test(`main ${event} clears a pending elicitation`, () => {
    const t = createAgentTree()
    at(t, 'Elicitation', 10, { mcpServerName: 'linear' })
    main(t, event, tool)
    assert.equal(waitingOnOf(t), undefined)
  })
}

test('subagent PermissionRequest / Elicitation mark that subagent waiting, not the main loop', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  sub(t, 'PreToolUse', SUB, 'Bash')
  at(t, 'PermissionRequest', 1, { subagentId: SUB, toolName: 'Bash' })
  at(t, 'Elicitation', 2, { subagentId: SUB2, mcpServerName: 'linear' })
  assert.deepEqual(waitingOnOf(t), { subagents: [SUB, SUB2] })
  // Subagent bookkeeping is unchanged: both are in flight.
  assert.deepEqual([...t.subagents].sort(), [SUB, SUB2].sort())
  assert.equal(resolveState(t), 'running')
})

test("a subagent's next hook clears only its own wait", () => {
  const t = createAgentTree()
  at(t, 'PermissionRequest', 1, { subagentId: SUB, toolName: 'Bash' })
  at(t, 'PermissionRequest', 1, { subagentId: SUB2, toolName: 'Edit' })
  sub(t, 'PostToolUse', SUB, 'Bash')
  assert.deepEqual(waitingOnOf(t), { subagents: [SUB2] })
  sub(t, 'SubagentStop', SUB2)
  assert.equal(waitingOnOf(t), undefined)
})

test("a subagent's Notification (the late echo of its own prompt) keeps it waiting", () => {
  const t = createAgentTree()
  at(t, 'PermissionRequest', 1, { subagentId: SUB, toolName: 'Bash' })
  at(t, 'Notification', 2, { subagentId: SUB, notificationType: 'permission_prompt' })
  assert.deepEqual(waitingOnOf(t)?.subagents, [SUB])
})

test('main Stop leaves subagent waits alone, exactly as it leaves `subagents` alone', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  at(t, 'PermissionRequest', 1, { subagentId: SUB, toolName: 'Bash' })
  main(t, 'Stop')
  assert.deepEqual(waitingOnOf(t)?.subagents, [SUB])
  assert.equal(resolveState(t), 'background')
  main(t, 'UserPromptSubmit')
  main(t, 'PreToolUse', 'Read')
  assert.deepEqual(waitingOnOf(t)?.subagents, [SUB])
})

test('Notification records the latest type as-is; main UserPromptSubmit clears it', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  at(t, 'Notification', 1, { notificationType: 'permission_prompt' })
  assert.deepEqual(waitingOnOf(t), { lastNotification: { type: 'permission_prompt', at: 1 } })
  at(t, 'Notification', 2, { notificationType: 'quota_auto_resume_fired' })
  assert.deepEqual(waitingOnOf(t)?.lastNotification, { type: 'quota_auto_resume_fired', at: 2 })
  // Untyped (a relaying computer from before the field was forwarded): null, not dropped.
  at(t, 'Notification', 3)
  assert.deepEqual(waitingOnOf(t)?.lastNotification, { type: null, at: 3 })
  // Turn end and tool calls do not clear it.
  main(t, 'Stop')
  assert.deepEqual(waitingOnOf(t)?.lastNotification, { type: null, at: 3 })
  main(t, 'UserPromptSubmit')
  assert.equal(waitingOnOf(t), undefined)
})

test("a subagent's Notification is recorded too, and does not change the ladder's answer", () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  assert.equal(
    at(t, 'Notification', 4, { subagentId: SUB, notificationType: 'idle_prompt' }),
    'running'
  )
  assert.deepEqual(waitingOnOf(t)?.lastNotification, { type: 'idle_prompt', at: 4 })
})

test('waitingOnOf returns copies — mutating the snapshot does not reach the tree', () => {
  const t = createAgentTree()
  at(t, 'PermissionRequest', 1, { subagentId: SUB, toolName: 'Bash' })
  at(t, 'PermissionRequest', 2, { toolName: 'Edit' })
  const snap = waitingOnOf(t)!
  snap.subagents!.push('x')
  snap.permission!.toolName = 'mutated'
  assert.deepEqual(waitingOnOf(t), {
    permission: { toolName: 'Edit', since: 2 },
    subagents: [SUB]
  })
})

test('the waiting-on facts never change the TerminalState ladder', () => {
  const t = createAgentTree()
  main(t, 'UserPromptSubmit')
  main(t, 'Stop')
  assert.equal(at(t, 'PermissionRequest', 1, { toolName: 'Bash' }), null)
  assert.equal(at(t, 'Elicitation', 2, { mcpServerName: 's' }), null)
  assert.equal(main(t, 'ElicitationResult'), null)
  assert.equal(main(t, 'PostToolUseFailure', 'Bash'), null)
  assert.equal(t.awaitingUser, false)
  assert.equal(resolveState(t), 'idle')
})

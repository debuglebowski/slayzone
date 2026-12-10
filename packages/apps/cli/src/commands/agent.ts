import { Command } from 'commander'
import { apiFetch, apiGet, apiPost } from '../api'
import { resolveId } from './tasks/_shared'
import { deliverOption, EXIT_PROMPT, refuseSelfWait, type Delivery } from './chat'

/**
 * `slay agent` — drive a task's MAIN agent whatever it runs in: a chat tab
 * (`slay chat`) or a terminal (`slay pty`). For orchestrators that should not
 * care which mode a subtask uses. Exit codes as `slay chat wait`:
 * 0 settled, 1 error / not running, 2 timeout, 3 waiting on a prompt (chat).
 *
 * `slay agent wait --controlled`: an orchestrator waits for the first of the tasks it
 * controls to settle or wait on a prompt (same exit codes), and gets `--since` to pass
 * to its next wait so a turn that ends in between is not missed.
 */

interface AgentOpts {
  task?: string
}

const enc = encodeURIComponent

async function agentPath(
  opts: AgentOpts,
  sub: string,
  query: Record<string, string | number | undefined> = {}
): Promise<string> {
  const task = await resolveId(opts.task)
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v))
  const qs = params.toString()
  return `/api/agent/${enc(task)}/${sub}${qs ? `?${qs}` : ''}`
}

interface AgentWait {
  kind: 'chat' | 'pty'
  outcome: 'idle' | 'prompt' | 'dead' | 'error' | 'timeout'
  state?: string
  status?: { state: string; pendingRequestIds: string[] } | null
  error?: string
}

function exitFor(result: AgentWait, json: boolean): never {
  if (json) console.log(JSON.stringify(result, null, 2))
  else if (result.outcome === 'idle') console.log('idle')
  else if (result.outcome === 'prompt') console.log('waiting on a prompt — see `slay chat prompts`')
  else if (result.outcome === 'timeout')
    console.error(`Timeout: still ${result.status?.state ?? result.state ?? 'unknown'}`)
  else if (result.outcome === 'dead') console.error('The agent is not running')
  else console.error(`Error: ${result.error ?? 'turn failed'}`)
  process.exit(
    result.outcome === 'idle'
      ? 0
      : result.outcome === 'prompt'
        ? EXIT_PROMPT
        : result.outcome === 'timeout'
          ? 2
          : 1
  )
}

interface ControlledWait {
  events: { taskId: string; taskTitle: string; outcome: AgentWait['outcome']; at: string }[]
  since: string
  outcome: AgentWait['outcome']
}

const OUTCOME_TEXT: Record<string, string> = {
  idle: 'turn ended',
  prompt: 'waiting on a prompt',
  error: 'turn failed',
  dead: 'agent exited'
}

/** Wait for the tasks `opts.task` (default: this one) controls; exits like `exitFor`. */
async function waitControlled(
  opts: AgentOpts & { timeout: string; since?: string; json?: boolean }
): Promise<never> {
  const timeoutMs = parseInt(opts.timeout, 10)
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    console.error('--timeout takes milliseconds')
    process.exit(1)
  }
  if (opts.since !== undefined && Number.isNaN(Date.parse(opts.since))) {
    console.error('--since takes an ISO time (the --since a previous wait printed)')
    process.exit(1)
  }
  let since = opts.since ?? new Date().toISOString()
  const deadline = Date.now() + timeoutMs
  for (;;) {
    // The hub holds one request up to an hour: a longer wait asks again from the cursor.
    const slice = Math.min(3_600_000, Math.max(1000, deadline - Date.now()))
    const { data } = await apiGet<{ ok: true; data: ControlledWait }>(
      await agentPath(opts, 'controlled/wait', { since, timeout: slice })
    )
    since = data.since
    if (data.outcome === 'timeout' && Date.now() < deadline) continue
    if (opts.json) console.log(JSON.stringify(data, null, 2))
    else if (data.outcome === 'timeout')
      console.error(`Nothing settled within ${timeoutMs} ms. --since ${since}`)
    else {
      for (const e of data.events)
        console.log(
          `${e.taskTitle} (${e.taskId.slice(0, 8)}): ${OUTCOME_TEXT[e.outcome] ?? e.outcome}`
        )
      console.log(`--since ${since}`)
    }
    process.exit(
      data.outcome === 'idle'
        ? 0
        : data.outcome === 'prompt'
          ? EXIT_PROMPT
          : data.outcome === 'timeout'
            ? 2
            : 1
    )
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf-8')
}

const withTask = (cmd: Command) =>
  cmd.option('-t, --task <id>', 'Task id or prefix (default: $SLAYZONE_TASK_ID)')

export function agentCommand(): Command {
  const cmd = new Command('agent')
    .description(
      "Drive a task's main agent, chat or terminal alike (start, send, wait, read, interrupt)"
    )
    .showSuggestionAfterError(true)
    .showHelpAfterError(true)

  withTask(cmd.command('status'))
    .description('Show the agent: kind (chat|pty), mode, state, pending prompts')
    .option('--json', 'Output as JSON')
    .action(async (opts: AgentOpts & { json?: boolean }) => {
      const { data } = await apiGet<{ ok: true; data: Record<string, unknown> }>(
        await agentPath(opts, 'status')
      )
      if (opts.json) console.log(JSON.stringify(data, null, 2))
      else for (const [k, v] of Object.entries(data)) console.log(`${k.padEnd(16)} ${v}`)
    })

  withTask(cmd.command('start'))
    .description('Start the agent without sending a message (no-op if already running)')
    .option('--json', 'Output as JSON')
    .action(async (opts: AgentOpts & { json?: boolean }) => {
      const { data } = await apiPost<{ ok: true; data: { kind: string; started: boolean } }>(
        await agentPath(opts, 'start'),
        {}
      )
      if (opts.json) console.log(JSON.stringify(data, null, 2))
      else console.log(data.started ? 'started' : 'already running')
    })

  withTask(cmd.command('send [text]'))
    .description(
      'Send a message (chat: --deliver queue|steer, required mid-turn; terminal: submitted), starting the agent if needed'
    )
    .addOption(deliverOption('Chat: '))
    .option('--wait', 'Then wait until the agent settles')
    .option('--timeout <ms>', 'Timeout for --wait in milliseconds', '600000')
    .option('--json', 'Output as JSON')
    .action(
      async (
        text: string | undefined,
        opts: AgentOpts & { deliver?: Delivery; wait?: boolean; timeout: string; json?: boolean }
      ) => {
        if (!text) text = await readStdin()
        if (!text.trim()) {
          console.error('Nothing to send')
          process.exit(1)
        }
        if (opts.wait) refuseSelfWait(await resolveId(opts.task), undefined)
        const { data } = await apiPost<{ ok: true; data: Record<string, unknown> }>(
          await agentPath(opts, 'send'),
          { text, ...(opts.deliver ? { deliver: opts.deliver } : {}) }
        )
        if (!opts.wait) {
          if (opts.json) console.log(JSON.stringify(data, null, 2))
          return
        }
        // A terminal turn starts asynchronously: give it a beat to leave idle.
        if (data.kind === 'pty') await new Promise((r) => setTimeout(r, 1500))
        const { data: waited } = await apiGet<{ ok: true; data: AgentWait }>(
          await agentPath(opts, 'wait', { timeout: parseInt(opts.timeout, 10) })
        )
        exitFor(waited, opts.json === true)
      }
    )

  withTask(cmd.command('wait'))
    .description('Wait until the agent settles (0), asks (3), dies (1) or timeout (2)')
    .option('--timeout <ms>', 'Timeout in milliseconds', '600000')
    .option(
      '--controlled',
      'Wait for the first task this task controls to settle or wait on a prompt (orchestrators); prints the task and --since'
    )
    .option(
      '--since <iso>',
      '--controlled: only what settled after this (the --since a previous wait printed; default now)'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (
        opts: AgentOpts & { timeout: string; json?: boolean; controlled?: boolean; since?: string }
      ) => {
        if (opts.controlled) return waitControlled(opts)
        if (opts.since !== undefined) {
          console.error('--since goes with --controlled')
          process.exit(1)
        }
        refuseSelfWait(await resolveId(opts.task), undefined)
        const { data } = await apiGet<{ ok: true; data: AgentWait }>(
          await agentPath(opts, 'wait', { timeout: parseInt(opts.timeout, 10) })
        )
        exitFor(data, opts.json === true)
      }
    )

  withTask(cmd.command('read'))
    .description('Print what the agent said: chat transcript, or the terminal buffer')
    .option('--last <n>', 'Only the last N rows (chat) / lines (terminal)')
    .option('-v, --verbose', 'Chat: include thinking, tool results, notices')
    .action(async (opts: AgentOpts & { last?: string; verbose?: boolean }) => {
      const res = await apiFetch(
        await agentPath(opts, 'read', { last: opts.last, verbose: opts.verbose ? 1 : undefined })
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        console.error(body.error ?? `HTTP ${res.status}`)
        process.exit(1)
      }
      process.stdout.write(await res.text())
    })

  withTask(cmd.command('interrupt'))
    .description('Stop the running turn (chat: interrupt; terminal: Ctrl-C)')
    .action(async (opts: AgentOpts) => {
      const { data } = await apiPost<{ ok: true; data: { interrupted: boolean } }>(
        await agentPath(opts, 'interrupt'),
        {}
      )
      console.log(data.interrupted ? 'interrupted' : 'nothing to interrupt')
    })

  return cmd
}

/**
 * Background-job liveness for claude sessions.
 *
 * Claude can leave work running after a tool call returns: `Bash` with
 * run_in_background (or a foreground command auto-backgrounded on timeout) and
 * `Monitor`. The hub learns each job's id from claude's `PostToolUse` hook, but
 * claude fires NO hook when a job exits on its own — so the hub asks the computer,
 * which owns the process tree, which of those jobs still have a live process.
 *
 * A job is identified among the pty session's DESCENDANTS (claude's own children
 * by ppid — a job that daemonized away is finished as far as claude is concerned):
 *   - shell: stdout is claude's `<…>/tasks/<id>.output` file — exact, id-based.
 *   - monitor: stdout is a pipe, so its command line: claude runs every job as
 *     `<shell> -c "… && eval '<command>' …"` with POSIX single-quote escaping.
 *     Also the fallback for a shell job whose stdout could not be read.
 * A match that stops working (claude changes its wrapper) reads as "exited":
 * the indicator disappears rather than sticking.
 *
 * Servers: for each LIVE job, its own process subtree (the matched process + its
 * descendants) is checked for TCP sockets in LISTEN state — a dev server shows
 * up as `listening: [5173]`. Linux: socket inodes from `/proc/<pid>/fd` against
 * `/proc/net/tcp{,6}`; macOS: one batched `lsof -iTCP -sTCP:LISTEN`. Best-effort:
 * a failed lookup means "no ports known", never a failed probe.
 *
 * @module computer/background-jobs
 */

import { execFile } from 'node:child_process'
import { readdir, readFile, readlink } from 'node:fs/promises'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface BackgroundJobProbe {
  id: string
  kind: 'shell' | 'monitor'
  command: string | null
}

/** One live job and the TCP ports its process subtree listens on (sorted, deduped). */
export interface LiveBackgroundJob {
  id: string
  listening: number[]
}

export interface ProcRow {
  pid: number
  ppid: number
  args: string
}

const EXEC_TIMEOUT_MS = 5_000

/** `cmd` as claude passes it to `eval`: single-quoted, `'` → `'"'"'`. */
export function claudeEvalArg(cmd: string): string {
  return `'${cmd.replace(/'/g, `'"'"'`)}'`
}

/** Parse `ps -A -ww -o pid=,ppid=,args=` output. */
export function parsePsRows(out: string): ProcRow[] {
  const rows: ProcRow[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line)
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3].trim() })
  }
  return rows
}

/** Every process below `rootPid` (breadth-first, root excluded). */
export function descendantsOf(rootPid: number, rows: readonly ProcRow[]): ProcRow[] {
  const byParent = new Map<number, ProcRow[]>()
  for (const r of rows) {
    const list = byParent.get(r.ppid)
    if (list) list.push(r)
    else byParent.set(r.ppid, [r])
  }
  const out: ProcRow[] = []
  const queue = [rootPid]
  const seen = new Set(queue)
  while (queue.length > 0) {
    for (const child of byParent.get(queue.shift()!) ?? []) {
      if (seen.has(child.pid)) continue
      seen.add(child.pid)
      out.push(child)
      queue.push(child.pid)
    }
  }
  return out
}

/** Each live job's own processes: every descendant that IS the job (its stdout
 *  is the job's `tasks/<id>.output`, or its command line is the job's eval),
 *  plus everything below those. Jobs with no live process are absent; key order
 *  follows `jobs`. `stdoutByPid` maps a descendant to its fd 1 target, where known. */
export function matchJobProcesses(
  jobs: readonly BackgroundJobProbe[],
  descendants: readonly ProcRow[],
  stdoutByPid: ReadonlyMap<number, string>
): Map<string, number[]> {
  const out = new Map<string, number[]>()
  for (const job of jobs) {
    const outputFile = `/tasks/${job.id}.output`
    const evalArg = job.command ? `eval ${claudeEvalArg(job.command)}` : null
    const roots = descendants.filter(
      (d) =>
        (job.kind === 'shell' && stdoutByPid.get(d.pid)?.endsWith(outputFile) === true) ||
        (evalArg !== null && d.args.includes(evalArg))
    )
    if (roots.length === 0) continue
    const pids = new Set<number>()
    for (const root of roots) {
      if (pids.has(root.pid)) continue
      pids.add(root.pid)
      for (const d of descendantsOf(root.pid, descendants)) pids.add(d.pid)
    }
    out.set(job.id, [...pids])
  }
  return out
}

/** Ids of `jobs` with a live process among `descendants`. */
export function matchLiveJobs(
  jobs: readonly BackgroundJobProbe[],
  descendants: readonly ProcRow[],
  stdoutByPid: ReadonlyMap<number, string>
): string[] {
  return [...matchJobProcesses(jobs, descendants, stdoutByPid).keys()]
}

/** The inode of a `socket:[N]` fd link (Linux `/proc/<pid>/fd/*`), else null. */
export function socketInodeOf(link: string): string | null {
  return /^socket:\[(\d+)\]$/.exec(link)?.[1] ?? null
}

/** `/proc/net/tcp` or `/proc/net/tcp6` → inode → port, LISTEN rows only (state
 *  `0A`). `local_address` is `<hex addr>:<hex port>`. */
export function parseProcNetTcpListen(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/)
    // sl local rem st tx:rx tr:when retrnsmt uid timeout inode …
    if (cols.length < 10 || !/^\d+:$/.test(cols[0]) || cols[3] !== '0A') continue
    const port = Number.parseInt(cols[1].slice(cols[1].lastIndexOf(':') + 1), 16)
    const inode = cols[9]
    if (Number.isInteger(port) && port > 0 && /^\d+$/.test(inode) && inode !== '0') {
      out.set(inode, port)
    }
  }
  return out
}

/** `lsof -F pn` output (one `p<pid>` per process, one `n<addr>:<port>` per
 *  socket; other field lines ignored) → listening ports per pid. */
export function parseLsofListen(out: string): Map<number, number[]> {
  const ports = new Map<number, number[]>()
  let pid = 0
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1)) || 0
    else if (line.startsWith('n') && pid) {
      const m = /:(\d+)$/.exec(line.slice(1).trim())
      if (!m) continue
      const list = ports.get(pid)
      if (list) list.push(Number(m[1]))
      else ports.set(pid, [Number(m[1])])
    }
  }
  return ports
}

/** Each job's listening ports: the union over its processes, sorted + deduped. */
export function listeningByJob(
  processesByJob: ReadonlyMap<string, readonly number[]>,
  portsByPid: ReadonlyMap<number, readonly number[]>
): Map<string, number[]> {
  const out = new Map<string, number[]>()
  for (const [id, pids] of processesByJob) {
    const ports = new Set<number>()
    for (const pid of pids) for (const port of portsByPid.get(pid) ?? []) ports.add(port)
    out.set(
      id,
      [...ports].sort((a, b) => a - b)
    )
  }
  return out
}

/** TCP ports each of `pids` listens on, best-effort: any failure yields fewer
 *  (or no) entries, never a rejection. Linux: /proc. macOS: one `lsof`. */
async function readListeningPorts(pids: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>()
  if (pids.length === 0) return out
  if (process.platform === 'linux') {
    const pidByInode = new Map<string, number>()
    await Promise.all(
      pids.map(async (pid) => {
        const fds = await readdir(`/proc/${pid}/fd`).catch(() => [] as string[])
        await Promise.all(
          fds.map((fd) =>
            readlink(`/proc/${pid}/fd/${fd}`).then(
              (link) => {
                const inode = socketInodeOf(link)
                if (inode) pidByInode.set(inode, pid)
              },
              () => undefined
            )
          )
        )
      })
    )
    if (pidByInode.size === 0) return out
    const tables = await Promise.all(
      ['/proc/net/tcp', '/proc/net/tcp6'].map((path) => readFile(path, 'utf8').catch(() => ''))
    )
    for (const table of tables) {
      for (const [inode, port] of parseProcNetTcpListen(table)) {
        const pid = pidByInode.get(inode)
        if (pid === undefined) continue
        const list = out.get(pid)
        if (list) list.push(port)
        else out.set(pid, [port])
      }
    }
    return out
  }
  // `-a`: AND the filters (these pids, TCP, LISTEN); `-b -n -P -w`: no blocking
  // kernel calls, DNS/port lookups or warnings; `-F pn`: pid + name. lsof exits
  // 1 when some pid has no match — the output is still valid.
  const res = await execFileAsync(
    'lsof',
    ['-b', '-n', '-P', '-w', '-a', '-p', pids.join(','), '-iTCP', '-sTCP:LISTEN', '-F', 'pn'],
    { timeout: EXEC_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }
  ).catch((err: { stdout?: string }) => ({ stdout: err.stdout ?? '' }))
  return parseLsofListen(res.stdout)
}

/** fd 1 target of each pid, best-effort (a pid that exited or is unreadable is
 *  just absent). Linux: /proc. macOS: one `lsof` for all pids. */
async function readStdoutPaths(pids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  if (pids.length === 0) return out
  if (process.platform === 'linux') {
    await Promise.all(
      pids.map((pid) =>
        readlink(`/proc/${pid}/fd/1`).then(
          (path) => void out.set(pid, path),
          () => undefined
        )
      )
    )
    return out
  }
  // `-b -n -P -w`: no blocking kernel calls, DNS/port lookups or warnings; `-a`:
  // AND the filters; `-d 1`: fd 1 only; `-F pn`: machine-readable pid + name.
  // lsof exits 1 when some pid has no match — the output is still valid.
  const res = await execFileAsync(
    'lsof',
    ['-b', '-n', '-P', '-w', '-a', '-p', pids.join(','), '-d', '1', '-F', 'pn'],
    {
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024
    }
  ).catch((err: { stdout?: string }) => ({ stdout: err.stdout ?? '' }))
  let pid = 0
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid) out.set(pid, line.slice(1))
  }
  return out
}

/**
 * Which of `jobs` still run under `rootPid` (the pty session's process), each with
 * the TCP ports its own process subtree listens on. `null` when this platform
 * can't tell (Windows) — the caller must treat every job as finished rather than
 * show one forever.
 */
export async function probeBackgroundJobs(
  rootPid: number,
  jobs: readonly BackgroundJobProbe[]
): Promise<LiveBackgroundJob[] | null> {
  if (process.platform === 'win32') return null
  if (jobs.length === 0) return []
  const { stdout } = await execFileAsync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,args='], {
    timeout: EXEC_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024
  })
  const descendants = descendantsOf(rootPid, parsePsRows(stdout))
  const needStdout = jobs.some((j) => j.kind === 'shell')
  const stdoutByPid = needStdout
    ? await readStdoutPaths(descendants.map((d) => d.pid))
    : new Map<number, string>()
  const processes = matchJobProcesses(jobs, descendants, stdoutByPid)
  // Only the live jobs' own processes are inspected for sockets.
  const jobPids = [...new Set([...processes.values()].flat())]
  const portsByPid = await readListeningPorts(jobPids).catch(() => new Map<number, number[]>())
  return [...listeningByJob(processes, portsByPid)].map(([id, listening]) => ({ id, listening }))
}

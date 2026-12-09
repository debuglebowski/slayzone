/**
 * Background-job liveness: which of claude's background jobs (`Bash`
 * run_in_background, `Monitor`) still have a live process under a pty session.
 *
 * Claude fires no hook when a job exits on its own, so the hub asks the computer,
 * which owns the process tree. Fixtures are the real shapes from claude 2.1.311
 * on macOS (`ps -A -ww -o pid=,ppid=,args=` and the job shells' fd 1).
 */
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createServer } from 'node:net'
import {
  claudeEvalArg,
  descendantsOf,
  listeningByJob,
  matchJobProcesses,
  matchLiveJobs,
  parseLsofListen,
  parseProcNetTcpListen,
  parsePsRows,
  probeBackgroundJobs,
  socketInodeOf
} from './background-jobs'

const SNAP = `/bin/zsh -c source /Users/k/.claude/shell-snapshots/snapshot-zsh-1-x.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB 2>/dev/null || true`
const shellArgs = (cmd: string): string =>
  `${SNAP} && eval ${claudeEvalArg(cmd)} < /dev/null && pwd -P >| /tmp/claude-6854-cwd`

const PS = [
  `  1     0 /sbin/launchd`,
  `100     1 /bin/sh -c ulimit -n 65535; exec claude --session-id s`,
  `200   100 ${shellArgs('sleep 300')}`,
  `201   200 sleep 300`,
  `300   100 ${shellArgs(`echo "it's" 'q'; sleep 25`)}`,
  `400   100 ${shellArgs('tail -f log')}`,
  `500     1 ${shellArgs('tail -f log')}`, // same command, NOT under this session
  `600   100 /Applications/Pen.app/mcp-server --agent claudeCodeCLI`
].join('\n')

describe('claudeEvalArg', () => {
  it('reproduces claude single-quote escaping', () => {
    // Observed: eval 'echo "it'"'"'s" '"'"'q'"'"'; sleep 25'
    expect(claudeEvalArg(`echo "it's" 'q'; sleep 25`)).toBe(
      `'echo "it'"'"'s" '"'"'q'"'"'; sleep 25'`
    )
  })
})

describe('descendantsOf', () => {
  it('walks the whole subtree, not just direct children, and excludes the root', () => {
    const rows = parsePsRows(PS)
    expect(descendantsOf(100, rows).map((r) => r.pid)).toEqual([200, 300, 400, 600, 201])
  })

  it('returns nothing for an unknown root', () => {
    expect(descendantsOf(999, parsePsRows(PS))).toEqual([])
  })
})

describe('matchLiveJobs', () => {
  const desc = descendantsOf(100, parsePsRows(PS))

  it('a shell job is alive when a descendant writes to tasks/<id>.output', () => {
    const stdout = new Map([[200, '/private/tmp/claude-501/p/s/tasks/bg7siv1aw.output']])
    const jobs = [
      { id: 'bg7siv1aw', kind: 'shell' as const, command: null },
      { id: 'gone12345', kind: 'shell' as const, command: null }
    ]
    expect(matchLiveJobs(jobs, desc, stdout)).toEqual(['bg7siv1aw'])
  })

  it('a monitor job (stdout is a pipe) is alive by its eval command line', () => {
    const jobs = [{ id: 'b9pbuzi0i', kind: 'monitor' as const, command: 'tail -f log' }]
    expect(matchLiveJobs(jobs, desc, new Map())).toEqual(['b9pbuzi0i'])
  })

  it('a command containing quotes still matches', () => {
    const jobs = [
      {
        id: 'm2',
        kind: 'monitor' as const,
        command: `echo "it's" 'q'; sleep 25`
      }
    ]
    expect(matchLiveJobs(jobs, desc, new Map())).toEqual(['m2'])
  })

  it('a same-command process outside the session does not count', () => {
    const outside = descendantsOf(100, parsePsRows(PS)).filter((r) => r.pid !== 400)
    const jobs = [{ id: 'm3', kind: 'monitor' as const, command: 'tail -f log' }]
    expect(matchLiveJobs(jobs, outside, new Map())).toEqual([])
  })

  it('a shell job whose stdout is unreadable falls back to its command line', () => {
    const jobs = [{ id: 'bx', kind: 'shell' as const, command: 'sleep 300' }]
    expect(matchLiveJobs(jobs, desc, new Map())).toEqual(['bx'])
  })
})

describe('matchJobProcesses', () => {
  const desc = descendantsOf(100, parsePsRows(PS))

  it("a live job's processes are its matched process plus that process's subtree", () => {
    // 201 inherits 200's stdout, so it matches too; still one subtree.
    const stdout = new Map([
      [200, '/private/tmp/claude-501/p/s/tasks/bgA.output'],
      [201, '/private/tmp/claude-501/p/s/tasks/bgA.output']
    ])
    const jobs = [
      { id: 'bgA', kind: 'shell' as const, command: null },
      { id: 'mon', kind: 'monitor' as const, command: 'tail -f log' },
      { id: 'gone', kind: 'shell' as const, command: null }
    ]
    const procs = matchJobProcesses(jobs, desc, stdout)
    expect([...procs.keys()]).toEqual(['bgA', 'mon'])
    expect([...procs.get('bgA')!].sort()).toEqual([200, 201])
    expect(procs.get('mon')).toEqual([400])
  })

  it('a job matched by command line also owns the children below it', () => {
    const jobs = [{ id: 'bx', kind: 'shell' as const, command: 'sleep 300' }]
    expect(matchJobProcesses(jobs, desc, new Map()).get('bx')).toEqual([200, 201])
  })
})

describe('socketInodeOf', () => {
  it('reads the inode of a socket fd link and nothing else', () => {
    expect(socketInodeOf('socket:[123456]')).toBe('123456')
    expect(socketInodeOf('pipe:[123456]')).toBeNull()
    expect(socketInodeOf('/dev/null')).toBeNull()
  })
})

describe('parseProcNetTcpListen', () => {
  // Real /proc/net/tcp and /proc/net/tcp6 shapes (Linux 6.x).
  const TCP = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0000000000000000 100 0 0 10 0',
    '   1: 00000000:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 222 1 0000000000000000 100 0 0 10 0',
    '   2: 0100007F:0BB8 0100007F:D2F0 01 00000000:00000000 00:00000000 00000000  1000        0 333 1 0000000000000000 20 4 30 10 -1'
  ].join('\n')
  const TCP6 = [
    '  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 00000000000000000000000001000000:1435 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 444 1 0000000000000000 100 0 0 10 0'
  ].join('\n')

  it('maps the inode of every LISTEN row (state 0A) to its port; other states are skipped', () => {
    expect(parseProcNetTcpListen(TCP)).toEqual(
      new Map([
        ['111', 3000],
        ['222', 8080]
      ])
    )
    expect(parseProcNetTcpListen(TCP6)).toEqual(new Map([['444', 5173]]))
  })

  it('ignores garbage', () => {
    expect(parseProcNetTcpListen('')).toEqual(new Map())
    expect(parseProcNetTcpListen('nonsense line\n')).toEqual(new Map())
  })
})

describe('parseLsofListen', () => {
  it('reads `-F pn` output into ports per pid', () => {
    const out = [
      'p200',
      'f23',
      'n*:3000',
      'f24',
      'n[::1]:3000',
      'p400',
      'f5',
      'n127.0.0.1:5173',
      ''
    ].join('\n')
    expect(parseLsofListen(out)).toEqual(
      new Map([
        [200, [3000, 3000]],
        [400, [5173]]
      ])
    )
  })

  it('ignores names without a port', () => {
    expect(parseLsofListen('p1\nnfoo\n')).toEqual(new Map())
  })
})

describe('listeningByJob', () => {
  it("unions the job's processes' ports, sorted and deduped; a job without ports gets []", () => {
    const procs = new Map([
      ['dev', [200, 201]],
      ['mon', [400]]
    ])
    const ports = new Map([
      [200, [5173, 3000]],
      [201, [3000]],
      [999, [1234]]
    ])
    expect(listeningByJob(procs, ports)).toEqual(
      new Map([
        ['dev', [3000, 5173]],
        ['mon', []]
      ])
    )
  })
})

describe.skipIf(process.platform === 'win32')('probeBackgroundJobs (real processes)', () => {
  it('finds a live job by command line, then drops it once it exits', async () => {
    const cmd = 'sleep 30'
    // Shaped like a claude job shell: `sh -c "… eval '<cmd>' …"` under this process.
    const child = spawn('/bin/sh', ['-c', `true && eval ${claudeEvalArg(cmd)} < /dev/null`], {
      stdio: 'ignore'
    })
    try {
      await new Promise((r) => setTimeout(r, 200))
      const jobs = [{ id: 'j1', kind: 'monitor' as const, command: cmd }]
      expect(await probeBackgroundJobs(process.pid, jobs)).toEqual([{ id: 'j1', listening: [] }])
      child.kill('SIGKILL')
      await new Promise((r) => child.once('exit', r))
      expect(await probeBackgroundJobs(process.pid, jobs)).toEqual([])
    } finally {
      child.kill('SIGKILL')
    }
  })

  it('finds a live shell job by its stdout file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bgjobs-'))
    // Real layout is `<…>/tasks/<id>.output`.
    mkdirSync(join(dir, 'tasks'))
    const out = openSync(join(dir, 'tasks', 'zzjob1.output'), 'w')
    const child = spawn('/bin/sh', ['-c', 'sleep 30'], {
      stdio: ['ignore', out, out]
    })
    try {
      await new Promise((r) => setTimeout(r, 200))
      const jobs = [{ id: 'zzjob1', kind: 'shell' as const, command: null }]
      expect(await probeBackgroundJobs(process.pid, jobs)).toEqual([
        { id: 'zzjob1', listening: [] }
      ])
    } finally {
      child.kill('SIGKILL')
      closeSync(out)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("reports the TCP ports a live job's process tree listens on", async () => {
    // A free port, then a job-shaped shell whose CHILD (node) listens on it.
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const p = (probe.address() as { port: number }).port
        probe.close(() => resolve(p))
      })
    })
    const cmd = `${process.execPath} -e "require('net').createServer().listen(${port}, '127.0.0.1'); setTimeout(() => {}, 30000)"`
    // Own process group, so the cleanup reaches node below the shell too.
    const child = spawn('/bin/sh', ['-c', `true && eval ${claudeEvalArg(cmd)} < /dev/null`], {
      stdio: 'ignore',
      detached: true
    })
    try {
      const jobs = [{ id: 'srv', kind: 'monitor' as const, command: cmd }]
      let res: Awaited<ReturnType<typeof probeBackgroundJobs>> = null
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 100))
        res = await probeBackgroundJobs(process.pid, jobs)
        if (res?.[0]?.listening.length) break
      }
      expect(res).toEqual([{ id: 'srv', listening: [port] }])
    } finally {
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        // already gone
      }
    }
  })
})

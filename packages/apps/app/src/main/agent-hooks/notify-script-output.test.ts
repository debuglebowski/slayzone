import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { installNotifyScript, parseNotifyVersion } from '@slayzone/platform/agent-hooks'
import { NOTIFY_SCRIPT_SOURCE } from './sources'

/**
 * notify.sh stdout: the ONE JSON object the agent reads as hook output. The script
 * prints the endpoint's body only when the endpoint marks it as hook output
 * (`application/vnd.slayzone.hook-output+json`; no endpoint sends any since report
 * enforcement was retired, but the shared script keeps the contract for every release
 * channel) and it is a JSON object; anything else — an older endpoint's
 * `{"ok":true}` (Codex refuses unknown fields), an error, a timeout — prints `{}`.
 * It always exits 0, and stdout is always exactly one line.
 */
const HOOK_OUTPUT = 'application/vnd.slayzone.hook-output+json'

const tmpDirs: string[] = []
const servers: http.Server[] = []
afterEach(() => {
  for (const s of servers.splice(0)) s.close()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

async function serve(status: number, type: string | null, body: string): Promise<string> {
  const server = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.writeHead(status, type ? { 'content-type': type } : {})
      res.end(body)
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const addr = server.address()
  return `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/api/agent-hook`
}

/**
 * `shell`: agents run the script by path (its `#!/bin/sh` — dash on Linux), the
 * computer dispatcher through `bash`; both must produce the same stdout.
 */
async function run(
  url: string,
  shell: 'bash' | 'sh' = 'bash'
): Promise<{ status: number | null; stdout: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slz-notify-out-'))
  tmpDirs.push(dir)
  const target = path.join(dir, 'notify.sh')
  await installNotifyScript({ source: NOTIFY_SCRIPT_SOURCE, targetPath: target })
  // Async: the endpoint lives in this process, so a sync spawn would starve it.
  const child = spawn(shell, [target], {
    env: {
      PATH: process.env.PATH ?? '',
      SLAYZONE_AGENT_HOOK_URL: url,
      SLAYZONE_AGENT_ID: 'claude-code',
      SLAYZONE_AGENT_HOOK_CONTEXT: '{"v":1,"taskId":"t"}'
    }
  })
  let stdout = ''
  child.stdout.on('data', (c: Buffer) => (stdout += c.toString()))
  // Outside SlayZone (no hook URL) the script exits without reading its input, so
  // the write can meet a closed pipe: EPIPE is that, not a failure (CI flake).
  child.stdin.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EPIPE') throw err
  })
  child.stdin.end('{"hook_event_name":"Stop","session_id":"s"}')
  const status = await new Promise<number | null>((r) => child.on('close', r))
  return { status, stdout }
}

describe('notify.sh hook output', () => {
  test('is version 5 or newer (the hook-output contract)', () => {
    expect(parseNotifyVersion(NOTIFY_SCRIPT_SOURCE)).toBeGreaterThanOrEqual(5)
  })

  test.each(['bash', 'sh'] as const)('prints the endpoint’s hook output (%s)', async (shell) => {
    if (process.platform === 'win32') return
    const block = '{"decision":"block","reason":"Report first."}'
    expect(await run(await serve(200, HOOK_OUTPUT, block), shell)).toEqual({
      status: 0,
      stdout: `${block}\n`
    })
    // A charset parameter is still hook output.
    expect(await run(await serve(200, `${HOOK_OUTPUT}; charset=utf-8`, block), shell)).toEqual({
      status: 0,
      stdout: `${block}\n`
    })
    // An older endpoint's plain answer is not.
    expect(
      await run(await serve(200, 'application/json; charset=utf-8', '{"ok":true}'), shell)
    ).toEqual({ status: 0, stdout: '{}\n' })
  })

  test('prints {} for an older endpoint’s plain JSON answer', async () => {
    if (process.platform === 'win32') return
    const url = await serve(200, 'application/json; charset=utf-8', '{"ok":true}')
    expect(await run(url)).toEqual({ status: 0, stdout: '{}\n' })
  })

  test('prints {} for hook output that is not a JSON object, or an error status', async () => {
    if (process.platform === 'win32') return
    expect(await run(await serve(200, HOOK_OUTPUT, 'nope'))).toEqual({ status: 0, stdout: '{}\n' })
    expect(await run(await serve(200, HOOK_OUTPUT, ''))).toEqual({ status: 0, stdout: '{}\n' })
    expect(await run(await serve(503, HOOK_OUTPUT, '{"decision":"block"}'))).toEqual({
      status: 0,
      stdout: '{}\n'
    })
  })

  test('prints {} when nothing listens', async () => {
    if (process.platform === 'win32') return
    const url = await serve(200, null, '')
    for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
    expect(await run(url)).toEqual({ status: 0, stdout: '{}\n' })
  })

  test('prints nothing outside SlayZone (no hook URL)', async () => {
    if (process.platform === 'win32') return
    expect(await run('')).toEqual({ status: 0, stdout: '' })
  })
})

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { VoiceModelFile } from '../shared'
import { isAbortError } from '../shared'
import { NodeModelStorage } from './model-installer'

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'slz-voice-install-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) execFileSync('rm', ['-rf', d])
})

function sha(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

/** A fetch that serves `body` in 64 KB chunks (optionally stalling after the first). */
function serve(body: Buffer, opts: { stall?: boolean } = {}): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const signal = init?.signal
    let offset = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= body.length) return controller.close()
        if (opts.stall && offset > 0) {
          return new Promise<void>((_, reject) =>
            signal?.addEventListener('abort', () => reject(new Error('aborted')))
          )
        }
        controller.enqueue(body.subarray(offset, offset + 65536))
        offset += 65536
      }
    })
    return new Response(stream, { status: 200 })
  }) as typeof fetch
}

function tarBz2(): { archive: Buffer; name: string } {
  const src = tempDir()
  const name = 'model-dir'
  mkdirSync(join(src, name))
  writeFileSync(join(src, name, 'tokens.txt'), 'a b c\n'.repeat(50_000))
  const out = join(src, 'm.tar.bz2')
  execFileSync('tar', ['-cjf', out, '-C', src, name])
  return { archive: readFileSync(out), name }
}

describe('NodeModelStorage', () => {
  it('downloads, verifies and extracts an archive into place', async () => {
    const { archive, name } = tarBz2()
    const dir = tempDir()
    const file: VoiceModelFile = {
      url: 'https://example.test/m.tar.bz2',
      installed: name,
      bytes: archive.length,
      sha256: sha(archive),
      approxMb: 1
    }
    const storage = new NodeModelStorage(dir, serve(archive))
    const progress: number[] = []
    await storage.install(file, {
      signal: new AbortController().signal,
      onProgress: (n) => progress.push(n)
    })
    expect(await storage.isInstalled(file)).toBe(true)
    expect(readFileSync(join(dir, name, 'tokens.txt'), 'utf8')).toMatch(/^a b c/)
    expect(progress.at(-1)).toBe(archive.length)
    expect(readdirSync(dir)).toEqual([name])
    await storage.remove(file)
    expect(existsSync(join(dir, name))).toBe(false)
  })

  it('refuses a corrupted download and leaves nothing behind', async () => {
    const body = Buffer.from('not the model')
    const dir = tempDir()
    const file: VoiceModelFile = {
      url: 'https://example.test/silero_vad.onnx',
      installed: 'silero_vad.onnx',
      bytes: body.length,
      sha256: '0'.repeat(64),
      approxMb: 1
    }
    const storage = new NodeModelStorage(dir, serve(body))
    await expect(
      storage.install(file, { signal: new AbortController().signal, onProgress: () => {} })
    ).rejects.toThrow(/sha256/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('cancels with an AbortError', async () => {
    const body = Buffer.alloc(300_000, 1)
    const dir = tempDir()
    const file: VoiceModelFile = {
      url: 'https://example.test/big.onnx',
      installed: 'big.onnx',
      bytes: body.length,
      sha256: sha(body),
      approxMb: 1
    }
    const abort = new AbortController()
    const storage = new NodeModelStorage(dir, serve(body, { stall: true }))
    const run = storage.install(file, { signal: abort.signal, onProgress: () => {} })
    setTimeout(() => abort.abort(), 20)
    const err = await run.catch((e: unknown) => e)
    expect(isAbortError(err)).toBe(true)
    expect(readdirSync(dir)).toEqual([])
  })
})

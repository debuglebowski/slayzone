import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { abortError, isArchive, type VoiceModelFile, type VoiceModelStorage } from '../shared'

/**
 * The voice models on this computer (Node: desktop main and the dev script). One pass
 * per file: the download streams through sha256 into `tar` (archives) or a file,
 * inside a staging folder next to the models; only a verified result is renamed into
 * place, so a half install never looks installed. Archives need the system `tar`
 * (bsdtar on macOS and Windows; GNU tar with bzip2 on Linux).
 */

const STAGING_PREFIX = '.staging-'

export class NodeModelStorage implements VoiceModelStorage {
  constructor(
    private readonly dir: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async isInstalled(file: VoiceModelFile): Promise<boolean> {
    return existsSync(join(this.dir, file.installed))
  }

  async remove(file: VoiceModelFile): Promise<void> {
    await rm(join(this.dir, file.installed), { recursive: true, force: true })
  }

  /** Leftovers of installs cut off by a quit or crash. */
  async cleanStaging(): Promise<void> {
    const entries = await readdir(this.dir).catch(() => [] as string[])
    await Promise.all(
      entries
        .filter((e) => e.startsWith(STAGING_PREFIX))
        .map((e) => rm(join(this.dir, e), { recursive: true, force: true }))
    )
  }

  async install(
    file: VoiceModelFile,
    { signal, onProgress }: { signal: AbortSignal; onProgress: (received: number) => void }
  ): Promise<void> {
    if (signal.aborted) throw abortError()
    await mkdir(this.dir, { recursive: true })
    const staging = await mkdtemp(join(this.dir, STAGING_PREFIX))
    try {
      const res = await this.fetchImpl(file.url, { signal, redirect: 'follow' }).catch((err) => {
        throw signal.aborted ? abortError() : new Error(`Download failed: ${errorText(err)}`)
      })
      if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`)
      const hash = createHash('sha256')
      let received = 0
      let reported = 0
      const meter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          hash.update(chunk)
          received += chunk.length
          // ~4 updates per MB is plenty for a progress bar.
          if (received - reported >= 256 * 1024) {
            reported = received
            onProgress(received)
          }
          cb(null, chunk)
        }
      })
      const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
      const sink: { stream: Writable; done: Promise<void>; kill?: () => void } = isArchive(file)
        ? untar(staging)
        : { stream: createWriteStream(join(staging, file.installed)), done: Promise.resolve() }
      try {
        await pipeline(body, meter, sink.stream, { signal })
        await sink.done
      } catch (err) {
        sink.kill?.()
        throw signal.aborted ? abortError() : err
      }
      onProgress(received)
      if (received !== file.bytes) {
        throw new Error(`Download incomplete: ${received} of ${file.bytes} bytes`)
      }
      const digest = hash.digest('hex')
      if (digest !== file.sha256) throw new Error('Download corrupted (sha256 mismatch)')
      const extracted = join(staging, file.installed)
      if (!existsSync(extracted)) throw new Error(`Archive has no ${file.installed}`)
      const target = join(this.dir, file.installed)
      await rm(target, { recursive: true, force: true })
      await rename(extracted, target)
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
}

/** `tar -xjf - -C dir`, as a writable; `done` settles once tar exited. */
function untar(dir: string): { stream: Writable; done: Promise<void>; kill: () => void } {
  const child = spawn(tarBinary(), ['-xjf', '-', '-C', dir], {
    stdio: ['pipe', 'ignore', 'pipe']
  })
  let stderr = ''
  child.stderr.on('data', (d: Buffer) => {
    stderr += d.toString()
  })
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', (err) => reject(new Error(`Cannot run tar: ${err.message}`)))
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Extracting failed (tar ${code}): ${stderr.trim().slice(0, 300)}`))
    })
  })
  // A failed tar must not leave the pipeline waiting for it.
  done.catch(() => undefined)
  return { stream: child.stdin, done, kill: () => child.kill() }
}

function tarBinary(): string {
  if (process.platform === 'win32') {
    // bsdtar ships with Windows 10+; a Git-for-Windows tar on PATH cannot do bzip2 from stdin.
    return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  }
  return 'tar'
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

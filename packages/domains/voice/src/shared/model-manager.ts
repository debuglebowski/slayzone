import { ttsEntry, type TtsChoice } from './tts-catalog'
import {
  ALL_VOICE_MODELS,
  CORE_VOICE_MODELS,
  modelBytes,
  voiceModel,
  type VoiceModelFile,
  type VoiceModelSpec
} from './models'
import { abortError, isAbortError } from './providers'

/**
 * The voice models on THIS device: which are installed, which are downloading, and
 * the install / cancel / delete actions. Platform-neutral — each platform supplies
 * the file work (`VoiceModelStorage`): desktop main over Node, the phone over the
 * `slayzone-voice` module and expo-file-system.
 */

export type VoiceModelState =
  | { state: 'absent' }
  /** `received` of `total` bytes downloaded (every file of the model). */
  | { state: 'downloading'; received: number; total: number }
  | { state: 'installed' }
  /** The last install failed (the model stays absent). */
  | { state: 'failed'; error: string }

/** Every known model's state, by model id. */
export type VoiceModelsSnapshot = Record<string, VoiceModelState>

export interface VoiceModelStorage {
  /** The file is in the models directory (installs only ever rename into place). */
  isInstalled(file: VoiceModelFile): Promise<boolean>
  /**
   * Download, verify (bytes + sha256), extract and rename into place. Progress is the
   * bytes downloaded so far. Rejects with an `AbortError` once `signal` aborts, leaving
   * nothing behind.
   */
  install(
    file: VoiceModelFile,
    opts: { signal: AbortSignal; onProgress: (received: number) => void }
  ): Promise<void>
  remove(file: VoiceModelFile): Promise<void>
}

/** The models a voice needs: the VAD, the STT and — for a local voice — its TTS. */
export function modelsForVoice(tts: TtsChoice): VoiceModelSpec[] {
  const entry = ttsEntry(tts)
  return entry.kind === 'local' ? [...CORE_VOICE_MODELS, entry.model] : [...CORE_VOICE_MODELS]
}

/** Of `specs`, those not installed in `snapshot`. */
export function modelsMissing(
  snapshot: VoiceModelsSnapshot,
  specs: readonly VoiceModelSpec[]
): VoiceModelSpec[] {
  return specs.filter((s) => snapshot[s.id]?.state !== 'installed')
}

/** Listening can start: the VAD and the STT are installed. */
export function coreModelsInstalled(snapshot: VoiceModelsSnapshot): boolean {
  return modelsMissing(snapshot, CORE_VOICE_MODELS).length === 0
}

/** Bytes still to download for `specs` (what a "Download" button promises). */
export function bytesToDownload(
  snapshot: VoiceModelsSnapshot,
  specs: readonly VoiceModelSpec[]
): number {
  return modelsMissing(snapshot, specs).reduce((sum, s) => sum + modelBytes(s), 0)
}

export function formatMegabytes(bytes: number): string {
  const mb = bytes / 1_000_000
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`
}

export class VoiceModelManager {
  private snapshot: VoiceModelsSnapshot = {}
  private readonly running = new Map<string, AbortController>()
  private readonly listeners = new Set<(s: VoiceModelsSnapshot) => void>()
  private refreshing: Promise<VoiceModelsSnapshot> | null = null

  constructor(
    private readonly storage: VoiceModelStorage,
    private readonly models: readonly VoiceModelSpec[] = ALL_VOICE_MODELS
  ) {
    for (const m of models) this.snapshot[m.id] = { state: 'absent' }
  }

  current(): VoiceModelsSnapshot {
    return this.snapshot
  }

  /** Read what is installed from disk (downloads in flight keep their state). */
  refresh(): Promise<VoiceModelsSnapshot> {
    if (this.refreshing) return this.refreshing
    const run = Promise.all(
      this.models.map(async (m) => {
        const all = await Promise.all(m.files.map((f) => this.storage.isInstalled(f)))
        return [m.id, all.every(Boolean)] as const
      })
    ).then((rows) => {
      const next: VoiceModelsSnapshot = { ...this.snapshot }
      for (const [id, installed] of rows) {
        if (this.running.has(id)) continue
        const prev = next[id]
        if (installed) next[id] = { state: 'installed' }
        // A failure stays shown until the next attempt.
        else if (prev?.state !== 'failed') next[id] = { state: 'absent' }
      }
      this.set(next)
      return this.snapshot
    })
    this.refreshing = run.finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  subscribe(listener: (s: VoiceModelsSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Download and install one model (no-op while it is installing or installed). */
  async install(id: string): Promise<void> {
    const spec = this.models.find((m) => m.id === id) ?? voiceModel(id)
    if (!spec) throw new Error(`Unknown voice model: ${id}`)
    if (this.running.has(id) || this.snapshot[id]?.state === 'installed') return
    const abort = new AbortController()
    this.running.set(id, abort)
    const total = modelBytes(spec)
    const done = new Array<number>(spec.files.length).fill(0)
    const progress = (): void => {
      if (abort.signal.aborted) return
      const received = done.reduce((a, b) => a + b, 0)
      this.patch(id, { state: 'downloading', received, total })
    }
    progress()
    try {
      // One file at a time: progress reads in order and a phone link is not split.
      for (const [i, file] of spec.files.entries()) {
        if (abort.signal.aborted) throw abortError()
        if (await this.storage.isInstalled(file)) {
          done[i] = file.bytes
          progress()
          continue
        }
        await this.storage.install(file, {
          signal: abort.signal,
          onProgress: (received) => {
            done[i] = Math.min(received, file.bytes)
            progress()
          }
        })
        done[i] = file.bytes
        progress()
      }
      this.running.delete(id)
      this.patch(id, { state: 'installed' })
    } catch (err) {
      this.running.delete(id)
      if (isAbortError(err) || abort.signal.aborted) {
        this.patch(id, { state: 'absent' })
        return
      }
      this.patch(id, { state: 'failed', error: err instanceof Error ? err.message : String(err) })
    }
  }

  cancel(id: string): void {
    this.running.get(id)?.abort()
  }

  /** Cancel a download in flight, or delete an installed model's files. */
  async remove(id: string): Promise<void> {
    const spec = this.models.find((m) => m.id === id)
    if (!spec) return
    this.cancel(id)
    // Files shared with another installed model are kept (none today; future-proof).
    const shared = new Set(
      this.models
        .filter((m) => m.id !== id && this.snapshot[m.id]?.state === 'installed')
        .flatMap((m) => m.files.map((f) => f.installed))
    )
    for (const f of spec.files) if (!shared.has(f.installed)) await this.storage.remove(f)
    this.patch(id, { state: 'absent' })
  }

  private patch(id: string, state: VoiceModelState): void {
    this.set({ ...this.snapshot, [id]: state })
  }

  private set(next: VoiceModelsSnapshot): void {
    this.snapshot = next
    for (const l of this.listeners) l(next)
  }
}

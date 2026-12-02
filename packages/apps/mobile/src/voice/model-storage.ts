/**
 * The voice models on this phone: `<documents>/voice-models`, excluded from backups (they
 * are re-downloadable). Same rules as desktop's installer: a download lands in a staging
 * folder, is checked (size + sha256), extracted there (`.tar.bz2`, natively) and only
 * then renamed into place — a half install never looks installed. Downloads use an iOS
 * background session, so they keep going while the app is in the background.
 */
import { Directory, File, Paths } from 'expo-file-system'
import {
  abortError,
  isArchive,
  VOICE_MODELS_DIRNAME,
  VoiceModelManager,
  type VoiceModelFile,
  type VoiceModelStorage
} from '@slayzone/voice/shared'
import { SlayzoneVoice, uriToPath } from '../../modules/slayzone-voice'

const STAGING_PREFIX = '.staging-'

export function voiceModelsDir(): Directory {
  return new Directory(Paths.document, VOICE_MODELS_DIRNAME)
}

/** A path inside the models folder (what the native engine opens). */
export function voiceModelPath(...parts: string[]): string {
  return uriToPath(new File(voiceModelsDir(), ...parts).uri)
}

function entry(dir: Directory, name: string): File | Directory {
  const asDir = new Directory(dir, name)
  return asDir.exists ? asDir : new File(dir, name)
}

function basename(url: string): string {
  return url.slice(url.lastIndexOf('/') + 1)
}

let jobs = 0

export class PhoneModelStorage implements VoiceModelStorage {
  constructor(private readonly dir: Directory = voiceModelsDir()) {}

  async isInstalled(file: VoiceModelFile): Promise<boolean> {
    return entry(this.dir, file.installed).exists
  }

  async remove(file: VoiceModelFile): Promise<void> {
    const target = entry(this.dir, file.installed)
    if (target.exists) target.delete()
  }

  /** Leftovers of installs cut off by the app being closed. */
  cleanStaging(): void {
    if (!this.dir.exists) return
    for (const item of this.dir.list()) {
      if (item.name.startsWith(STAGING_PREFIX)) item.delete()
    }
  }

  async install(
    file: VoiceModelFile,
    { signal, onProgress }: { signal: AbortSignal; onProgress: (received: number) => void }
  ): Promise<void> {
    const native = SlayzoneVoice
    if (!native) throw new Error('This version of the app cannot run voice')
    if (signal.aborted) throw abortError()
    if (!this.dir.exists) this.dir.create({ intermediates: true, idempotent: true })
    native.excludeFromBackup(uriToPath(this.dir.uri))
    const staging = new Directory(this.dir, `${STAGING_PREFIX}${Date.now()}-${++jobs}`)
    staging.create()
    try {
      const download = new File(staging, basename(file.url))
      const task = File.createDownloadTask(file.url, download, {
        signal,
        sessionType: 'background',
        onProgress: ({ bytesWritten }) => onProgress(bytesWritten)
      })
      try {
        await task.downloadAsync()
      } catch (err) {
        throw signal.aborted ? abortError() : new Error(`Download failed: ${errorText(err)}`)
      } finally {
        task.release()
      }
      if (signal.aborted) throw abortError()
      if (download.size !== file.bytes) {
        throw new Error(`Download incomplete: ${download.size} of ${file.bytes} bytes`)
      }
      const digest = await download.digest('SHA-256')
      if (digest !== file.sha256) throw new Error('Download corrupted (sha256 mismatch)')
      onProgress(file.bytes)
      if (isArchive(file)) {
        const jobId = `${staging.name}`
        const cancel = () => native.cancelExtract(jobId)
        signal.addEventListener('abort', cancel, { once: true })
        try {
          await native.extractTarBz2(uriToPath(download.uri), uriToPath(staging.uri), jobId)
        } catch (err) {
          throw signal.aborted ? abortError() : new Error(`Extracting failed: ${errorText(err)}`)
        } finally {
          signal.removeEventListener('abort', cancel)
        }
        download.delete()
      }
      const extracted = entry(staging, file.installed)
      if (!extracted.exists) throw new Error(`The download has no ${file.installed}`)
      const target = entry(this.dir, file.installed)
      if (target.exists) target.delete()
      await extracted.move(this.dir)
    } finally {
      if (staging.exists) staging.delete()
    }
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

let manager: VoiceModelManager | null = null

/** This phone's voice models (one manager for the app: downloads outlive screens). */
export function phoneVoiceModels(): VoiceModelManager {
  if (!manager) {
    const storage = new PhoneModelStorage()
    storage.cleanStaging()
    manager = new VoiceModelManager(storage)
  }
  return manager
}

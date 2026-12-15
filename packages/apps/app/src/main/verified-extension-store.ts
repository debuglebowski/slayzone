import AdmZip from 'adm-zip'
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { verifyWebStoreCrx } from './web-store-crx'

export const ONE_PASSWORD_ID = 'aeblfdkhhhdcdjpifhhbdiojplfjncoa'

const STORE_URL = 'https://clients2.google.com/service/update2/crx'
const MAX_PACKAGE_BYTES = 128 * 1024 * 1024
const VERSION = /^\d{1,5}(\.\d{1,5}){0,3}$/

type ExtensionHost = Pick<
  Electron.Session['extensions'],
  'getExtension' | 'loadExtension' | 'removeExtension'
>

interface LoadedPackage {
  directory: string
  contents: string
  version: string
}

function compareVersions(next: string, previous: string): number {
  const nextParts = next.split('.').map(Number)
  const previousParts = previous.split('.').map(Number)
  for (let i = 0; i < 4; i++) {
    const order = (nextParts[i] ?? 0) - (previousParts[i] ?? 0)
    if (order !== 0) return order
  }
  return 0
}

async function downloadPackage(
  extensionId: string,
  chromiumVersion: string,
  version?: string
): Promise<Buffer | null> {
  const url = new URL(STORE_URL)
  const request = new URLSearchParams({ id: extensionId })
  if (version) request.set('v', version)
  request.set('uc', '')
  url.search = new URLSearchParams({
    response: 'redirect',
    acceptformat: 'crx3',
    prodversion: chromiumVersion,
    x: request.toString()
  }).toString()

  // Chrome's redirect endpoint returns 204 when the installed version is current.
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) })
  if (version && response.status === 204) return null
  if (!response.ok || !response.body || !response.url.startsWith('https://')) {
    throw new Error(`The Chrome Web Store package download failed (HTTP ${response.status}).`)
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > MAX_PACKAGE_BYTES) {
        await reader.cancel()
        throw new Error('The Chrome Web Store package is too large.')
      }
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, size)
}

export function createVerifiedExtensionStore(
  extensions: ExtensionHost,
  extensionsPath: string,
  chromiumVersion: string,
  extensionId: string
) {
  if (!/^[a-p]{32}$/.test(extensionId)) throw new Error('Invalid extension ID.')
  const directory = join(extensionsPath, extensionId)
  const runtime = join(directory, 'runtime')
  const cachePath = join(directory, 'verified.crx')
  let loaded: LoadedPackage | undefined
  const isLoaded = () => !!loaded && extensions.getExtension(extensionId)?.path === loaded.contents

  async function loadPackage(candidate: LoadedPackage): Promise<void> {
    const extension = await extensions.loadExtension(candidate.contents)
    if (extension.id !== extensionId || extension.version !== candidate.version) {
      extensions.removeExtension(extension.id)
      throw new Error('Electron loaded an unexpected extension.')
    }
  }

  async function activate(crx: Buffer, mode: 'install' | 'restore' | 'reload'): Promise<void> {
    const save = mode === 'install'
    const { archive, manifestKey } = verifyWebStoreCrx(crx, extensionId)
    const zip = new AdmZip(archive)
    const manifest: Record<string, unknown> | null = JSON.parse(zip.readAsText('manifest.json'))
    const version = manifest?.version
    if (manifest?.manifest_version !== 3 || typeof version !== 'string' || !VERSION.test(version)) {
      throw new Error('The verified extension package has an invalid manifest.')
    }

    const previous = loaded
    if (previous) {
      const order = compareVersions(version, previous.version)
      if (order < 0) throw new Error('The Chrome Web Store returned an older extension version.')
      // A recovery re-activates the same signed version. Normal updates stay a no-op.
      if (order === 0 && mode !== 'reload') return
      if (mode === 'reload' && order !== 0) throw new Error('The saved extension version changed.')
    }

    await mkdir(runtime, { mode: 0o700, recursive: true })
    const staging = await mkdtemp(join(runtime, 'package-'))
    const candidate = { directory: staging, contents: join(staging, 'extension'), version }
    const stagedCrx = join(staging, 'verified.crx')
    try {
      zip.extractAllTo(candidate.contents, false)
      // Electron loads unpacked extensions. Retain the identity from the verified developer proof.
      await writeFile(
        join(candidate.contents, 'manifest.json'),
        JSON.stringify({ ...manifest, key: manifestKey })
      )
      if (save) await writeFile(stagedCrx, crx, { mode: 0o600, flag: 'wx' })

      if (previous) extensions.removeExtension(extensionId)
      let candidateLoaded = false
      try {
        await loadPackage(candidate)
        candidateLoaded = true
        // Commit the signed archive only after Electron accepts the candidate.
        if (save) await rename(stagedCrx, cachePath)
      } catch (error) {
        if (candidateLoaded) extensions.removeExtension(extensionId)
        if (previous) {
          try {
            await loadPackage(previous)
          } catch (rollbackError) {
            loaded = undefined
            throw new AggregateError(
              [error, rollbackError],
              'The extension could not reload. Restart to retry the saved package.'
            )
          }
        }
        throw error
      }
      loaded = candidate
      if (previous) {
        await rm(previous.directory, { recursive: true, force: true }).catch(() => {
          // Startup will clear obsolete runtime directories.
        })
      }
    } finally {
      if (loaded !== candidate) {
        await rm(staging, { recursive: true, force: true }).catch(() => {
          // Preserve the activation error. Startup will clear the staging directory.
        })
      }
    }
  }

  async function readCache() {
    const file = await open(cachePath, 'r').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (!file) return null
    try {
      if ((await file.stat()).size > MAX_PACKAGE_BYTES) {
        throw new Error('The saved Chrome Web Store package is too large.')
      }
      return await file.readFile()
    } finally {
      await file.close()
    }
  }

  return {
    isLoaded,
    async restore(): Promise<void> {
      if (loaded) return
      // Start from signed bytes. Old unpacked pilot files are never opened.
      await rm(runtime, { recursive: true, force: true })
      const crx = await readCache()
      if (crx) await activate(crx, 'restore')
    },

    async reload(): Promise<void> {
      // Verify and stage before unloading. Never reuse unpacked files or clear session data.
      const crx = await readCache()
      if (!crx || !isLoaded()) throw new Error('The installed extension is unavailable.')
      await activate(crx, 'reload')
    },

    async installOrUpdate(): Promise<void> {
      // The Web Store can unload the extension independently of this installer.
      // An absent extension needs a full download even if the version is current.
      if (!isLoaded()) loaded = undefined
      const crx = await downloadPackage(extensionId, chromiumVersion, loaded?.version)
      if (crx) await activate(crx, 'install')
    },

    async remove(): Promise<void> {
      await rm(cachePath, { force: true })
      if (isLoaded()) extensions.removeExtension(extensionId)
      loaded = undefined
      await rm(directory, { recursive: true, force: true })
    }
  }
}

export function createOnePasswordStore(
  extensions: ExtensionHost,
  extensionsPath: string,
  chromiumVersion: string
) {
  return createVerifiedExtensionStore(extensions, extensionsPath, chromiumVersion, ONE_PASSWORD_ID)
}

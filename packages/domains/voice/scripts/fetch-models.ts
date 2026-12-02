/**
 * Fetch the pinned local voice models from a terminal — the same installer (download,
 * sha256, extract, rename into place) as Settings → Voice in the app.
 *
 *   pnpm --filter @slayzone/voice models            # default models → client root
 *   pnpm --filter @slayzone/voice models --all      # + optional voices (the bench needs Kokoro)
 *   pnpm --filter @slayzone/voice models --dir <d>  # somewhere else
 *
 * Default dir: `~/.slayzone/<dev|stable>/client/voice-models` (SLAYZONE_RELEASE_CHANNEL
 * picks the bucket, as for the app).
 */
import { join } from 'node:path'
import { getClientRoot } from '@slayzone/platform'
import {
  ALL_VOICE_MODELS,
  DEFAULT_VOICE_MODELS,
  formatMegabytes,
  modelBytes,
  VOICE_MODELS_DIRNAME,
  VoiceModelManager
} from '../src/shared'
import { NodeModelStorage } from '../src/engine/model-installer'

const args = process.argv.slice(2)
const dirArg = args.indexOf('--dir')
const dir = dirArg >= 0 ? args[dirArg + 1] : join(getClientRoot(), VOICE_MODELS_DIRNAME)
const specs = args.includes('--all') ? ALL_VOICE_MODELS : DEFAULT_VOICE_MODELS

const storage = new NodeModelStorage(dir)
await storage.cleanStaging()
const manager = new VoiceModelManager(storage, specs)
await manager.refresh()
console.log(`voice models → ${dir}`)
let failed = false
for (const spec of specs) {
  if (manager.current()[spec.id]?.state === 'installed') {
    console.log(`  ✓ ${spec.label}`)
    continue
  }
  console.log(`  ↓ ${spec.label} (${formatMegabytes(modelBytes(spec))})`)
  let lastPct = -1
  const off = manager.subscribe((s) => {
    const st = s[spec.id]
    if (st?.state !== 'downloading') return
    const pct = Math.floor((st.received / st.total) * 100)
    if (pct >= lastPct + 10) {
      lastPct = pct
      process.stdout.write(`    ${pct}%\n`)
    }
  })
  await manager.install(spec.id)
  off()
  const st = manager.current()[spec.id]
  if (st?.state === 'failed') {
    failed = true
    console.error(`  ✗ ${spec.label}: ${st.error}`)
  }
}
console.log(failed ? 'done, with failures' : 'done')
process.exitCode = failed ? 1 : 0

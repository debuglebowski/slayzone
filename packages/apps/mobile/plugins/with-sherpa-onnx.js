// @ts-check
/**
 * Expo config plugin: puts sherpa-onnx's official iOS xcframework (the speech engine of
 * conversation mode, `modules/slayzone-voice`) where the module's podspec vendors it,
 * before `pod install`. Pinned to the release desktop runs (`sherpa-onnx-node` 2.0.1)
 * and to its sha256; downloaded once into `modules/slayzone-voice/ios/Frameworks/`
 * (gitignored), so a prebuild after the first is offline.
 *
 * Variant: `ios-shared-onnxruntime-static` — one dynamic framework (`SherpaOnnxC`) with
 * onnxruntime linked inside, so the app embeds a single binary.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod } = require('expo/config-plugins')

const SHERPA_ONNX_VERSION = '2.0.1'
const XCFRAMEWORK_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/xcframework/sherpa-onnx-v${SHERPA_ONNX_VERSION}-ios-shared-onnxruntime-static.xcframework.zip`
const XCFRAMEWORK_SHA256 = 'fc4c665e694322ced5393aafafaae6bb3e0a7449d98d5db60bc220ac7ac4cbc9'
const XCFRAMEWORK_NAME = 'SherpaOnnxC.xcframework'
/** Written next to the framework: a different pin re-downloads. */
const STAMP = '.sherpa-onnx-version'

/** @param {string} projectRoot */
function frameworksDir(projectRoot) {
  return path.join(projectRoot, 'modules', 'slayzone-voice', 'ios', 'Frameworks')
}

/**
 * Download, verify and unpack the xcframework unless the pinned one is in place.
 * @param {string} projectRoot
 */
async function ensureSherpaOnnx(projectRoot) {
  const dir = frameworksDir(projectRoot)
  const target = path.join(dir, XCFRAMEWORK_NAME)
  const stamp = path.join(dir, STAMP)
  if (fs.existsSync(target) && fs.existsSync(stamp)) {
    if (fs.readFileSync(stamp, 'utf8').trim() === XCFRAMEWORK_SHA256) return
  }
  const res = await fetch(XCFRAMEWORK_URL)
  if (!res.ok) throw new Error(`with-sherpa-onnx: download failed (HTTP ${res.status})`)
  const zip = Buffer.from(await res.arrayBuffer())
  const digest = crypto.createHash('sha256').update(zip).digest('hex')
  if (digest !== XCFRAMEWORK_SHA256) {
    throw new Error(`with-sherpa-onnx: sha256 mismatch (${digest}), refusing the download`)
  }
  const { unzipSync } = require('fflate')
  const files = unzipSync(new Uint8Array(zip))
  const staging = fs.mkdtempSync(path.join(path.dirname(dir), '.sherpa-'))
  try {
    for (const [name, data] of Object.entries(files)) {
      if (name.endsWith('/')) continue
      const rel = path.normalize(name)
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`with-sherpa-onnx: unsafe path in the archive: ${name}`)
      }
      const out = path.join(staging, rel)
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, data)
      // The framework binaries: executable, as a zip from Xcode has them.
      if (path.basename(out) === 'SherpaOnnxC') fs.chmodSync(out, 0o755)
    }
    if (!fs.existsSync(path.join(staging, XCFRAMEWORK_NAME))) {
      throw new Error(`with-sherpa-onnx: the archive has no ${XCFRAMEWORK_NAME}`)
    }
    fs.mkdirSync(dir, { recursive: true })
    fs.rmSync(target, { recursive: true, force: true })
    fs.renameSync(path.join(staging, XCFRAMEWORK_NAME), target)
    fs.writeFileSync(stamp, `${XCFRAMEWORK_SHA256}\n`)
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

/** @type {import('expo/config-plugins').ConfigPlugin} */
const withSherpaOnnx = (config) =>
  withDangerousMod(config, [
    'ios',
    async (c) => {
      await ensureSherpaOnnx(c.modRequest.projectRoot)
      return c
    }
  ])

module.exports = withSherpaOnnx
module.exports.ensureSherpaOnnx = ensureSherpaOnnx

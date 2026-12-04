// @ts-check
/**
 * What counts toward the native fingerprint (`runtimeVersion` policy `fingerprint`; an OTA
 * update reaches only binaries with the same hash). package.json scripts are dev tooling,
 * never native code, yet count by default: editing the `update` script once stranded the
 * installed TestFlight build from every later OTA update.
 */
const { SourceSkips } = require('@expo/fingerprint')

/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  sourceSkips: SourceSkips.PackageJsonScriptsAll
}

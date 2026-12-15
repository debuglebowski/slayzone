const { getConfig } = require('app-builder-lib/out/util/config/config')

module.exports = async ({ projectDir }) => {
  const base = await getConfig(projectDir, 'electron-builder.yml')
  const preview = process.env.SLZ_BUILD_1PASSWORD_PREVIEW === '1'
  const marker = preview ? 'slayzone-1password-preview' : 'slayzone-1password-pilot'
  return {
    ...base,
    // Builder merges arrays across extends. Clear routing after loading the base.
    extends: null,
    productName: preview ? 'SlayZone 1Password Preview' : 'SlayZone 1Password Pilot',
    directories: {
      ...base.directories,
      output: preview ? 'dist/1password-preview' : 'dist/1password-pilot'
    },
    publish: null,
    forceCodeSigning: true,
    protocols: [],
    mac: {
      ...base.mac,
      identity: 'Kahan Tech AB (DRAYKWYC94)',
      notarize: false,
      protocols: [],
      extendInfo: { ...base.mac.extendInfo, CFBundleURLTypes: [] }
    },
    extraResources: [
      ...base.extraResources,
      { from: `../../../scripts/pilot/${marker}`, to: marker }
    ]
  }
}

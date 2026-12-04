# Mobile app updates

Two ways to ship the iOS app:

| What changed | How it ships |
| --- | --- |
| JS, styles, assets only | Over the air: `pnpm --filter @slayzone/mobile run update --message "<what>"` (`run` is required: a bare `pnpm update` is pnpm's own dependency updater) |
| Native code (a new or upgraded native module, a config plugin, `app.json` native keys) | New TestFlight build (bump `ios.buildNumber`, archive, upload with `ExportOptions.plist`) |

## Over the air (EAS Update)

- `expo-updates`, channel `production` (`app.json` `updates.requestHeaders`, since the
  binary is built locally, not by EAS Build).
- `runtimeVersion` policy `fingerprint`: a hash of the native side. An update reaches
  only binaries with the same hash, so a JS update can never land on a binary missing a
  native module it needs. Build number and version bumps do not change it.
  package.json scripts do not either (`fingerprint.config.js` skips them: they are never
  native code).
- `pnpm --filter @slayzone/mobile fingerprint` prints the current hash. If it differs
  from the one the TestFlight build was made with, an update will not reach that build:
  ship a new TestFlight build.
- On the phone: checked at launch and whenever the app returns to the foreground (at
  most every 30 min). A downloaded update runs at the next cold start, or at once via
  Settings → About → Restart to update. About also shows which update is running.
- Development builds (Metro) never use updates.

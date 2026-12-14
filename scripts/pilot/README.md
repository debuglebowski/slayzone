# macOS 1Password pilot

## Local compatibility probe

Run `node scripts/pilot/1password-probe.mjs` after installing the locked dependencies. The probe launches the packaged Electron runtime without creating windows. It uses a temporary profile, a generated extension, and a synthetic native echo host. It checks first install, both cold-start orders, and a restart after removal.

On Electron 45.4.1 (Chromium 156.0.8078.100), restoring before shim setup skipped the fixture's manifest command. Shim-first preserved it. The restored worker reported the correct `browser`/`chrome` namespaces, tab and window APIs, OPFS, and both synthetic native messaging methods in both orders. Removal survived a cold restart.

The residual `Failed to start worker for extension …` diagnostic comes from `electron-chrome-web-store@0.13.0` in `loadAllExtensions`. The helper calls `session.serviceWorkers.startWorkerForScope()` immediately after loading the saved extension and logs the rejection. In an instrumented repeat, that call rejected before Electron emitted `registration-completed` in both cold-start orders. The fixture then responded, and post-registration calls resolved with and without a trailing slash in the scope. The eager-start diagnostic persists in the fixture probe after the manifest command fix.

## Official 1Password package

The official Web Store download for this Chromium version returned 1Password `8.12.48.25`, Manifest V3, with `nativeMessaging` permission. Sample CRX SHA-256 `d4100ee3b68a85f0a8b31a90943c41e9ea76a073929c7bd4a466460242a96e65`. The cause of the October blank page remains undetermined.

Kalle confirmed password autofill in the first pilot, and created a WebAuthn.io passkey in the test vault. He used that passkey after restarting the first pilot and again after installing the signature-verifying build. Desktop pairing, biometric unlock, TOTP, and passkey reuse in Chrome are pending.

The host-registration sample covers Kalle’s macOS login only. In `~/Library/Application Support/Google/Chrome/NativeMessagingHosts`, 1Password registers `com.1password.1password` with `1Password-BrowserSupport` and allows `chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/`. The `electron-chrome-extensions@4.10.0` shim searches that directory on macOS and checks `allowed_origins` before spawning the host. Keep the vendor manifest under 1Password’s management in its original location. Pairing with the signed pilot still requires the separate test login in the human checks below.

### Verify Chrome Web Store packages

The pilot checks both the official 1Password extension identity and the Chrome Web Store publisher proof against Chromium's production key before extracting CRX3 archives. Install and update use the same verified path. Startup rechecks the signed archive and extracts fresh files. A failed update keeps the prior verified archive. [Chromium verifier](https://chromium.googlesource.com/chromium/src/+/main/components/crx_file/crx_verifier.cc)

On the first launch after upgrading the earlier pilot, use **File → Open Private Sign-In → Install 1Password** to download a signed archive. The existing private session and extension ID preserve the test account's browser storage. Validate the upgraded build with the same test account before connecting a real vault.

## Build and verify locally

Use the combined tree with task `08d2fd35`'s private session, menu action, and access guards. Run these commands from the repository root on Apple Silicon.

```sh
CI_SKIP_POSTINSTALL=1 pnpm install --frozen-lockfile
bash scripts/pilot/build-1password-pilot.sh
```

Run `bash scripts/pilot/build-1password-pilot.sh --preview` for the integrated browser toolbar. It builds `packages/apps/app/dist/1password-preview/mac-arm64/SlayZone 1Password Preview.app`. Quit the pilot before opening the preview. Both use the same private profile and test vault. Check the app name next to the Apple menu for **SlayZone 1Password Preview**. Enter the test site's URL in **Search or enter URL** and press Return. The browser toolbar starts with **Workspace** on the left and shows **Open 1Password** to the right of the address field.

The build produces `packages/apps/app/dist/1password-pilot/mac-arm64/SlayZone 1Password Pilot.app`. It requires the installed **Developer ID Application: Kahan Tech AB (DRAYKWYC94)** signing identity and its local private key, and verifies the bundle signature, `DRAYKWYC94.zone.slay.app` application identifier, `.webauthn` keychain group, embedded profile, and empty URL scheme registrations. The pilot config uses the production entitlements and turns off publication and notarization.

The signed bundle's pilot marker selects `~/Library/Application Support/SlayZone 1Password Pilot` before main boots. `Electron` holds user data, `Sessions` holds Chromium sessions, `SlayZone` holds the local hub and client state, and `Extensions` holds the extension package. The 1Password session lives under `Sessions/Partitions/human-sign-in`. Private Sign-In is available from the native File menu. It creates private windows outside the task browser and its relay. The application rejects Playwright and both remote-debugging switches at startup.

## Human checks after review

Use a separate macOS login with Touch ID, a test-only 1Password account with zero company access, a fresh Chrome profile, and disposable relying-party accounts. Use this account's own desktop 1Password install and vault. The private window boundary applies to SlayZone's browser routes. Native screen capture, shell commands, filesystem access as the same OS user, and the OS login keychain sit outside that boundary.

1. **Install.** Copy the reviewed `SlayZone 1Password Pilot.app` into `/Applications` under its distinct filename. Open that bundle. Choose **File → Open Private Sign-In → Install 1Password**. Reopen the menu and record the displayed extension version. The package comes from the Chrome Web Store using ID `aeblfdkhhhdcdjpifhhbdiojplfjncoa`. [1Password's published extension ID](https://support.1password.com/deploy-1password-browser/)
2. **Pair desktop.** In the test 1Password desktop app, enable **Connect with 1Password in the browser**. Under **Settings → Browser → Add Browser**, select the signed pilot bundle. Use **File → Open Private Sign-In → Open 1Password** and confirm the extension connects to the desktop app and presents the test account. Record the first error and which step produced it if pairing fails. [Additional browser setup](https://support.1password.com/additional-browsers/) [Desktop integration settings](https://support.1password.com/connect-1password-browser-app/)
3. **Touch ID after restart.** Enable Touch ID in the test desktop app. Quit and reopen the pilot, lock the test vault, then open the extension. Confirm Touch ID unlocks the desktop vault and the extension resumes the same test account. Record whether the pairing survived the restart. [1Password unlock settings](https://support.1password.com/unlock-auto-lock/)
4. **Password and TOTP.** Store a password and TOTP seed for a disposable relying-party account in the test vault. Copy the relying party's HTTPS sign-in URL and choose **Open HTTPS URL from Clipboard**. Use 1Password to fill the credentials and the current one-time code. Confirm the relying party accepts both, then sign out.
5. **Existing passkey round trip.** In the fresh Chrome profile, use the official 1Password extension to create a passkey for a disposable relying-party account, then sign out. At the same HTTPS relying party in the pilot, select the existing passkey from 1Password and complete sign-in. Sign out, return to Chrome, and sign in again using the same 1Password item. Record the relying-party ID and outcomes. Keep passwords, seeds, codes, and private keys out of the report.
6. **New passkey from SlayZone to Chrome.** In SlayZone’s private sign-in window, register a second disposable passkey using a separate test account at the relying party. Confirm that 1Password saves the new passkey in the test vault. Sign out, open the same relying party in the fresh Chrome profile, and use the newly saved passkey to sign in to that account. Record this result separately from the existing-passkey check.
7. **Update and remove.** Use **Check for Update** and confirm the menu still shows an installed version and the same test vault works. Use **Remove 1Password**, quit, and reopen. Confirm the menu offers **Install 1Password** and the extension action is gone. Chrome should still be able to use the disposable credential independently. The dedicated pilot profile can be retired after the test.

Pilot results require each human check to be recorded separately. An extension showing up in the session and ordinary navigation both leave pairing, fill, and passkeys unverified.

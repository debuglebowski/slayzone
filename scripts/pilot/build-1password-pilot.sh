#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

case "${1:-}" in
  '') preview=0; variant=pilot; name=Pilot ;;
  --preview) preview=1; variant=preview; name=Preview ;;
  *) printf 'Usage: %s [--preview]\n' "$0" >&2; exit 2 ;;
esac

pnpm --filter @slayzone/cli build
pnpm --filter @slayzone/app prebuild
pnpm --filter @slayzone/app typecheck
pnpm --filter @slayzone/app exec electron-vite build

env -u CSC_LINK -u CSC_KEY_PASSWORD -u APPLE_ID -u APPLE_APP_SPECIFIC_PASSWORD \
  -u APPLE_API_KEY -u APPLE_API_KEY_ID -u APPLE_API_ISSUER -u APPLE_KEYCHAIN_PROFILE \
  SLZ_BUILD_1PASSWORD_PREVIEW="$preview" \
  pnpm --filter @slayzone/app exec electron-builder \
  --config ../../../scripts/pilot/electron-builder.1password.cjs --mac dir --arm64 --publish never

pilot_app="packages/apps/app/dist/1password-$variant/mac-arm64/SlayZone 1Password $name.app"
test -f "$pilot_app/Contents/Resources/slayzone-1password-$variant"
codesign --verify --deep --strict "$pilot_app"
python3 - "$pilot_app/Contents/Info.plist" <<'PY'
import plistlib, sys
with open(sys.argv[1], "rb") as file:
    info = plistlib.load(file)
assert not info.get("CFBundleURLTypes"), "Unexpected pilot URL registrations"
print("Pilot Info.plist contains no URL schemes")
PY
signature=$(codesign -dv --verbose=4 "$pilot_app" 2>&1)
printf '%s\n' "$signature" | rg -xF 'Identifier=zone.slay.app'
printf '%s\n' "$signature" | rg -xF 'Authority=Developer ID Application: Kahan Tech AB (DRAYKWYC94)'
printf '%s\n' "$signature" | rg -xF 'TeamIdentifier=DRAYKWYC94'

codesign -d --entitlements - --xml "$pilot_app" |
  python3 -c '
import plistlib, sys
entitlements = plistlib.loads(sys.stdin.buffer.read())
assert entitlements["com.apple.application-identifier"] == "DRAYKWYC94.zone.slay.app"
assert "DRAYKWYC94.zone.slay.app.webauthn" in entitlements["keychain-access-groups"]
'

profile="$pilot_app/Contents/embedded.provisionprofile"
cmp "$profile" packages/apps/app/build/embedded.provisionprofile
security cms -D -i "$profile" |
  python3 -c '
import datetime, plistlib, sys
profile = plistlib.loads(sys.stdin.buffer.read())
assert profile["Entitlements"]["com.apple.application-identifier"] == "DRAYKWYC94.zone.slay.app"
assert profile["ExpirationDate"] > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
print("Developer ID provisioning profile verified")
'

printf '%s\n' "$pilot_app"

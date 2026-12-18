#!/usr/bin/env bash
# Pins a new @slayzone/hub release: the one-line version change in
# app/package.json, plus the lockfile regenerated to match. Refuses anything but an exact x.y.z that exists on npm and
# was built by SlayZone's own release workflow from tag v<x.y.z>
# (scripts/verify-provenance.sh, the same check the image workflow runs).
#
# A release published by dispatching publish-npm.yml (no v* tag) is pinned by the
# ref and the exact commit that run built: --ref and --commit write
# app/release-source.json, which the provenance check then requires. Without them
# any old app/release-source.json is removed (tag release).
#
#   scripts/bump-hub.sh 0.36.1
#   scripts/bump-hub.sh 0.38.1 --ref refs/heads/main --commit <40-hex>
set -euo pipefail

usage() {
  echo "usage: bump-hub.sh <x.y.z> [--ref <git ref> --commit <40-hex>]   (an exact release: no range, no tag, no pre-release)" >&2
  exit 2
}
version="${1:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || usage
shift
ref="" commit=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ref) ref="${2:-}"; shift 2 || usage ;;
    --commit) commit="${2:-}"; shift 2 || usage ;;
    *) usage ;;
  esac
done
if [ -n "$ref$commit" ]; then
  [[ "$ref" =~ ^refs/(heads|tags)/[A-Za-z0-9._/-]+$ ]] || usage
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || usage
fi
for tool in npm jq; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../app"

npm view "@slayzone/hub@$version" version >/dev/null ||
  { echo "@slayzone/hub@$version is not on npm" >&2; exit 1; }
pin=release-source.json
prev="$(mktemp)"
had_pin=0
if [ -f "$pin" ]; then cp "$pin" "$prev"; had_pin=1; fi
if [ -n "$ref" ]; then
  jq -n --arg v "$version" --arg r "$ref" --arg c "$commit" '{version: $v, ref: $r, commit: $c}' >"$pin"
else
  rm -f "$pin"
fi
if ! "$here/verify-provenance.sh" "$version"; then
  if [ "$had_pin" = 1 ]; then cp "$prev" "$pin"; else rm -f "$pin"; fi
  rm -f "$prev"
  echo "refusing to pin @slayzone/hub@$version" >&2
  exit 1
fi
rm -f "$prev"

tmp="$(mktemp)"
jq --indent 2 --arg v "$version" '.dependencies["@slayzone/hub"] = $v' package.json >"$tmp"
mv "$tmp" package.json
npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null

got="$(jq -r '.packages["node_modules/@slayzone/hub"].version' package-lock.json)"
[[ "$got" == "$version" ]] || { echo "lockfile resolved $got, expected $version" >&2; exit 1; }
# The lockfile must pin the tarball whose provenance was just verified.
want="$(npm view "@slayzone/hub@$version" dist.integrity)"
got="$(jq -r '.packages["node_modules/@slayzone/hub"].integrity' package-lock.json)"
[[ "$got" == "$want" ]] || { echo "lockfile integrity $got, verified tarball $want" >&2; exit 1; }
echo "pinned @slayzone/hub@$version. Commit app/package.json, app/package-lock.json (and app/release-source.json) in a PR;"
echo "once merged, run gh workflow run hub-image.yml -f version=$version"

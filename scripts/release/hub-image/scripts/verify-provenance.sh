#!/usr/bin/env bash
# Proves that @slayzone/hub@<version> on npm was built by SlayZone's own release
# workflow: repository debuglebowski/slayzone, workflow .github/workflows/publish-npm.yml,
# tag v<version>, on a GitHub-hosted runner. A release published by dispatching that
# workflow (no v* tag: a v* tag also starts SlayZone's desktop release) is pinned in
# app/release-source.json instead: {"version", "ref", "commit"}. Then the ref must be
# exactly that ref and the certificate's source commit exactly that 40-hex commit.
# `npm audit signatures` only shows that SOME valid provenance exists, and a stolen npm token can publish with
# provenance from another repository. This checks the Sigstore certificate in
# the attestation, whose identity the publishing workflow cannot choose, against
# the exact tarball npm serves.
#
#   scripts/verify-provenance.sh <x.y.z> [<package-lock.json>]
#
# With a lockfile it also requires the lockfile's integrity for @slayzone/hub to
# be that tarball's, so what `npm ci` installs is what was attested.
#
# Run by the image workflow and by
# scripts/bump-hub.sh. Needs npm, curl, jq, openssl and gh (`gh attestation
# verify` with a local bundle needs no GitHub login).
set -euo pipefail

repo=debuglebowski/slayzone
workflow=.github/workflows/publish-npm.yml
pkg=@slayzone/hub
slsa=https://slsa.dev/provenance/v1

version="${1:-}"
lock="${2:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
  { echo "usage: verify-provenance.sh <x.y.z> [package-lock.json]" >&2; exit 2; }
for tool in npm curl jq openssl gh; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done
fail() { echo "provenance: REFUSED $pkg@$version: $*" >&2; exit 1; }

# Default: the tag release. app/release-source.json, when present, must name this
# version and pins the dispatched release's ref AND commit (a branch moves; a commit
# does not).
source_ref="refs/tags/v$version"
source_args=()
commit=""
pin="$(cd "$(dirname "$0")/.." && pwd)/app/release-source.json"
if [ -f "$pin" ]; then
  [ "$(jq -r .version "$pin")" = "$version" ] || fail "$pin names version $(jq -r .version "$pin")"
  source_ref="$(jq -r .ref "$pin")"
  commit="$(jq -r .commit "$pin")"
  [[ "$source_ref" =~ ^refs/(heads|tags)/[A-Za-z0-9._/-]+$ ]] || fail "$pin ref '$source_ref' is not a git ref"
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || fail "$pin commit '$commit' is not a 40-hex commit"
  source_args=(--source-digest "$commit")
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The tarball exactly as npm serves it, checked against npm's recorded integrity.
npm pack "$pkg@$version" --pack-destination "$work" --silent >/dev/null
tarball="$work/slayzone-hub-$version.tgz"
[ -f "$tarball" ] || fail "npm pack produced no $tarball"
integrity="$(npm view "$pkg@$version" dist.integrity)"
got="sha512-$(openssl dgst -sha512 -binary "$tarball" | openssl base64 -A)"
[ "$got" = "$integrity" ] || fail "tarball $got is not npm's integrity $integrity"
if [ -n "$lock" ]; then
  locked="$(jq -r --arg p "node_modules/$pkg" '.packages[$p].integrity' "$lock")"
  [ "$locked" = "$integrity" ] || fail "$lock has integrity $locked, npm has $integrity"
fi

# The SLSA provenance bundle npm stores for this version.
url="$(npm view "$pkg@$version" dist.attestations.url)"
[[ "$url" == https://registry.npmjs.org/* ]] || fail "attestation URL '$url' is not on registry.npmjs.org"
curl -fsS "$url" |
  jq -c --arg t "$slsa" '.attestations[] | select(.predicateType == $t) | .bundle' >"$work/provenance.jsonl"
[ -s "$work/provenance.jsonl" ] || fail "no SLSA provenance attestation"

# Signature, transparency log, subject digest (sha512 of the tarball) and the
# certificate's identity: repository, signing workflow, ref (and commit), hosted runner.
gh attestation verify "$tarball" --bundle "$work/provenance.jsonl" --digest-alg sha512 \
  --predicate-type "$slsa" --repo "$repo" --signer-workflow "$repo/$workflow" \
  --source-ref "$source_ref" ${source_args[@]+"${source_args[@]}"} --deny-self-hosted-runners --format json \
  --jq '.[0].verificationResult.signature.certificate
        | {sourceRepositoryURI, sourceRepositoryRef, sourceRepositoryDigest, buildSignerURI, runnerEnvironment}' ||
  fail "gh attestation verify"
echo "provenance: $pkg@$version ($integrity) built by $repo $workflow at $source_ref${commit:+ ($commit)}"

#!/usr/bin/env bash
# The image declares /data as a volume. --rm also cleans up that anonymous volume.
set -euo pipefail

image="${1:?usage: smoke-image.sh <image> <version>}"
version="${2:?expected hub version required}"
cid="$(docker run -d --rm --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges -e SLAYZONE_HUB_LISTEN_ADDRESS=127.0.0.1:8080 "$image")"
trap 'docker stop "$cid" >/dev/null 2>&1 || true' EXIT

for _ in {1..30}; do
  if body="$(docker exec "$cid" node -e "
    fetch('http://127.0.0.1:8080/health', {redirect: 'error', signal: AbortSignal.timeout(2000)})
      .then(async r => { if (r.status !== 200) process.exit(1); console.log(await r.text()) })
      .catch(() => process.exit(1))" 2>/dev/null)"; then
    jq -e --arg version "$version" '.ok == true and .version == $version' <<<"$body" >/dev/null ||
      { echo "Unexpected /health response for $version: $body" >&2; exit 1; }
    echo "/health 200, hub $version"
    exit 0
  fi
  sleep 2
done
echo "Hub failed to become healthy" >&2
docker logs "$cid" >&2
exit 1

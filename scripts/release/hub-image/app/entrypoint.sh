#!/bin/sh
# The image's entrypoint. Reads the hub auth secret from the tmpfs file the VM's
# pre-start step wrote (mounted read-only at /run/secrets) into the hub's
# environment, so the value exists only in this process's memory: never in a
# unit file, never in Podman's container config on disk. Then becomes the hub.
set -eu
secret=/run/secrets/hub-auth-secret
if [ -r "$secret" ]; then
  SLAYZONE_HUB_AUTH_SECRET="$(cat "$secret")"
  export SLAYZONE_HUB_AUTH_SECRET
fi
exec slayzone-hub "$@"

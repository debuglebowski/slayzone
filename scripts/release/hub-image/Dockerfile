# syntax=docker/dockerfile:1
#
# The SlayZone hub image: exactly the @slayzone/hub release in
# app/package-lock.json, nothing else. Built, smoke-tested, Trivy-scanned and
# pushed by .github/workflows/hub-image.yml on manual dispatch.
#
# Base pinned by digest, the same in both stages. Node 24: the hub's `engines`.

FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS build
# Toolchain only for native modules (better-sqlite3), in case no prebuilt binary
# matches; it stays in this stage.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY app/package.json app/package-lock.json ./
# `npm ci`: the lockfile, exactly, or fail. Optional dependencies left out:
# node-pty is only for hub-run terminals, which are off.
RUN npm ci --omit=optional --omit=dev --no-audit --no-fund \
 && npm cache clean --force

FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS rootfs
# The hub's own user, fixed UID/GID for bind mounts. /data is the
# only writable place at runtime: the root filesystem is read-only under Podman.
# npm, npx and corepack come with the base image and are not needed to run the
# hub: removed, so their own dependencies are neither attack surface nor Trivy
# findings.
# Debian security fixes not yet in any base digest: libzstd1 deb12u1
# (CVE-2026-124851), linux-pam deb12u3 (CVE-2025-6020), zlib1g deb12u1
# (CVE-2026-85091), util-linux deb12u4 (CVE-2026-53613),
# glibc deb12u15 (CVE-2026-136270), shadow deb12u1 (CVE-2026-150246).
# Only these packages, only upgraded; drop once a base digest ships them. The
# pushed image is the scanned one, by digest.
RUN apt-get update \
 && apt-get install -y --no-install-recommends --only-upgrade \
      libzstd1 libpam0g libpam-modules libpam-modules-bin libpam-runtime zlib1g \
      bsdutils libblkid1 libmount1 libsmartcols1 libuuid1 mount util-linux util-linux-extra libc6 libc-bin \
      login passwd \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
 && groupadd -r -g 10001 slayzone \
 && useradd -r -u 10001 -g 10001 -M -d /nonexistent -s /usr/sbin/nologin slayzone \
 && install -d -o 10001 -g 10001 -m 0750 /data

COPY --from=build /app/node_modules /app/node_modules
COPY app/entrypoint.sh /usr/local/bin/slayzone-hub-entrypoint

# One flat layer: a file removed above still sits in the base image's own layer,
# on the host's disk, where disk scanners report it (npm's glob and semver:
# CVE-2026-137196, CVE-2026-118773, CVE-2026-137201).
FROM scratch
COPY --from=rootfs / /
ARG HUB_VERSION=unknown
LABEL org.opencontainers.image.title="slayzone-hub" \
      org.opencontainers.image.description="SlayZone hub (@slayzone/hub)" \
      org.opencontainers.image.source="https://github.com/debuglebowski/slayzone" \
      org.opencontainers.image.version="${HUB_VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0"

ENV PATH=/app/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    SLAYZONE_ROOT=/data \
    HOME=/tmp

USER 10001:10001
VOLUME ["/data"]
EXPOSE 8080

# Port from SLAYZONE_HUB_LISTEN_ADDRESS, 8080 if unset.
HEALTHCHECK --interval=60s --timeout=10s --start-period=60s \
  CMD ["node", "-e", "const p=(process.env.SLAYZONE_HUB_LISTEN_ADDRESS||'0.0.0.0:8080').split(':').pop();fetch('http://127.0.0.1:'+p+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

ENTRYPOINT ["/usr/local/bin/slayzone-hub-entrypoint"]

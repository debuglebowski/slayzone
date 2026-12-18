# Hub image

Publish a Linux amd64 image only when needed. Desktop and npm releases do not trigger this workflow.

1. From this directory, run `scripts/bump-hub.sh 0.48.0` with the chosen version.
   For an npm release published manually instead of from a tag, add
   `--ref refs/heads/main --commit <full-source-sha>` using the npm publish run.
   Review the changes under `app/` and merge the pin through a PR.
2. Run `gh workflow run hub-image.yml --ref main -f version=0.48.0` with that exact version.
   The input must match both manifests. CI checks npm signatures and the tarball's
   Sigstore provenance against this repository and its npm publishing workflow.
3. Copy `ghcr.io/debuglebowski/slayzone-hub@sha256:…` from the run summary.
   The version tag is for discovery. The digest identifies the manifest that passed
   startup, HTTP 200, version and Trivy checks. Fixable HIGH or CRITICAL findings
   block publication. Record any time-limited exceptions in `.trivyignore.yaml`.

The image runs as `10001:10001`. Mount writable storage at `/data` and provide
writable temporary space at `/tmp` when using a read-only root. The optional
`/run/secrets/hub-auth-secret` file supplies the auth secret. This image omits
optional native modules, including `node-pty`, for hubs with local processes disabled.

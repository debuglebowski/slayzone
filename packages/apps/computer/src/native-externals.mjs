/**
 * Modules every bundle of computer code leaves to node_modules at runtime: native
 * addons (a prebuilt .node binary esbuild cannot bundle) and optional native
 * accelerators. ONE list for the shipped bin.cjs (build.mjs) and the test fixtures that
 * bundle computer code: a copy here and there missed @reflink/reflink and failed every
 * such bundle on its .node binary.
 *
 * - node-pty, better-sqlite3: native, required.
 * - node-datachannel (WebRTC, docs/direct-link.md): native, optional at runtime;
 *   without it the computer offers no WebRTC (rtc-runtime.ts).
 * - @reflink/reflink (APFS folder clone, tree-clone.ts): native, optional; without it a
 *   worktree's ignored files are cloned with `cp -cR`, file by file.
 * - bufferutil, utf-8-validate: optional native ws accelerators.
 */
export const COMPUTER_NATIVE_EXTERNALS = [
  'node-pty',
  'better-sqlite3',
  'node-datachannel',
  '@reflink/reflink',
  'bufferutil',
  'utf-8-validate'
]

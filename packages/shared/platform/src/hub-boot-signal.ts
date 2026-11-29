/**
 * What a hub says on stdout, before it listens, when this boot will take far longer
 * than an ordinary one: it is applying a staged backup restore (restore-swap.ts), which
 * integrity-checks, copies and fsyncs a whole database and then migrates it. The
 * desktop's supervisor (sidecar-server-supervisor.ts) gives such a child
 * {@link HUB_SLOW_BOOT_TIMEOUT_MS} to answer `/health` instead of the ordinary boot
 * deadline — killing it mid-copy would only restart the same copy, start after start.
 */
export const HUB_SLOW_BOOT_LINE = '[slayzone] slow boot: applying a staged restore'

/** How long a hub that announced {@link HUB_SLOW_BOOT_LINE} has to become healthy. */
export const HUB_SLOW_BOOT_TIMEOUT_MS = 15 * 60_000

/** Whether one stdout line of the hub is {@link HUB_SLOW_BOOT_LINE}. */
export function isHubSlowBootLine(line: string): boolean {
  return line.trim() === HUB_SLOW_BOOT_LINE
}

/**
 * Run `gh` on the computer.
 *
 * `gh` authenticates as whoever owns the machine it runs on. Running it on the
 * hub meant the PR panel spoke as the HUB while the agent pushed as the COMPUTER —
 * two identities for one repository, and only one of them had credentials for it.
 * So it moves here, where the checkout and the credentials already are.
 *
 * One generic exec, not one handler per subcommand. The hub keeps its eleven
 * typed functions (`listOpenPrs`, `createPr`, `getPrComments`, …) and all their
 * JSON parsing; only the process crosses over. Eleven frames would be eleven
 * chances for the wire drift this contract has already paid for four times.
 *
 * argv, never a shell string. A PR title or comment body is arbitrary user text,
 * and routing it through a shell would make quoting a security boundary.
 *
 * @module computer/handlers/gh
 */

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import {
  ghAccountParamsSchema,
  ghExecParamsSchema,
  HubToComputerMethods,
  type GhExecResult
} from '@slayzone/computer-transport/shared'
import { mergePathLists } from '@slayzone/platform'
import { judgePath } from '../path-jail'
import type { HandlerContext, HubMethodTable } from './types'

const DEFAULT_TIMEOUT_MS = 30_000
/** gh can emit a large diff; the PR-diff caller reads whole patches. */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

export function createGhHandlers(ctx: HandlerContext): HubMethodTable {
  /** Run gh in `cwd` (already judged). Resolves on failure: callers branch on status. */
  function runGh(
    args: string[],
    cwd: string,
    timeoutMs: number | undefined,
    stdin: string | undefined
  ): Promise<GhExecResult> {
    return new Promise((resolve) => {
      const child = execFile(
        'gh',
        args,
        {
          cwd,
          timeout: timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxBuffer: MAX_OUTPUT_BYTES,
          // No credential overlay: gh must see this machine's own `GH_*`/`GITHUB_TOKEN`
          // and credential helpers. Injecting any would be SlayZone taking custody
          // of credentials it deliberately does not hold. Only PATH may change: a
          // configured bin override dir resolves first, as for every spawn.
          env: ctx.config.binOverrideDir
            ? { ...process.env, PATH: mergePathLists(ctx.config.binOverrideDir, process.env.PATH) }
            : process.env
        },
        (err, stdout, stderr) => {
          // Resolve on failure rather than reject: every caller above already
          // branches on a non-zero status, and gh uses exit codes for ordinary
          // answers ("no pull requests found") as well as real errors.
          const status =
            err && typeof (err as { code?: unknown }).code === 'number'
              ? ((err as { code: number }).code as number)
              : err
                ? null
                : 0
          resolve({ status, stdout: stdout ?? '', stderr: stderr ?? '' })
        }
      )
      // A PR body can be long enough to be awkward as an argv entry; callers pass
      // it on stdin and gh reads `--body-file -`.
      if (stdin !== undefined) {
        child.stdin?.end(stdin)
      }
    })
  }

  // `async` deliberately: validation and the jail check must surface as a
  // REJECTION, not a synchronous throw from a Promise-returning function. Callers
  // await this, and a function that sometimes throws before returning its promise
  // is a footgun for every one of them.
  async function ghExec(rawParams: unknown): Promise<GhExecResult> {
    const params = ghExecParamsSchema.parse(rawParams)
    const cwd = judgePath(params.cwd, ctx.config.allowedRoots)
    return runGh(params.args, cwd, params.timeoutMs, params.stdin)
  }

  /**
   * An account-level `gh api …` (the review inbox's search): about this machine's
   * GitHub account, not a checkout, so it runs in the home folder — never a folder the
   * hub names — and only `gh api` is admitted (the schema refuses anything else).
   */
  async function ghAccount(rawParams: unknown): Promise<GhExecResult> {
    const params = ghAccountParamsSchema.parse(rawParams)
    return runGh(params.args, homedir(), params.timeoutMs, undefined)
  }

  return { [HubToComputerMethods.ghExec]: ghExec, [HubToComputerMethods.ghAccount]: ghAccount }
}

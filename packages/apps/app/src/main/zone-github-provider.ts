/**
 * The Mac update feed from the bundle-id move on: `zone-latest-mac.yml` (betas:
 * `zone-beta-mac.yml`, falling back to `zone-latest-mac.yml`) instead of
 * `latest-mac.yml` / `beta-mac.yml`.
 *
 * Why: once releases carry the new bundle id, `latest-mac.yml` must keep pointing old
 * clients (which can't read anything else) at the mover release (a "bridge"), so new
 * clients need files of their own. A plain `channel: zone` doesn't do it: for a
 * prerelease tag GitHubProvider reads `<prerelease>-mac.yml`, the same file old beta
 * clients read. Prefixing every channel file name separates them for stable and beta.
 * Verified against the real provider in zone-github-provider.test.ts.
 */
import githubProviderModule from 'electron-updater/out/providers/GitHubProvider.js'

const { GitHubProvider } = githubProviderModule

export const MAC_FEED_PREFIX = 'zone-'

type GithubArgs = ConstructorParameters<typeof GitHubProvider>

export class ZoneGitHubProvider extends GitHubProvider {
  /** Built by electron-updater's `provider: 'custom'` from app-update.yml's github feed. */
  constructor(
    options: Omit<GithubArgs[0], 'provider'> & { provider: string },
    updater: GithubArgs[1],
    runtimeOptions: GithubArgs[2]
  ) {
    super({ ...options, provider: 'github' }, updater, runtimeOptions)
  }

  protected override getCustomChannelName(channel: string): string {
    return `${MAC_FEED_PREFIX}${super.getCustomChannelName(channel)}`
  }
}

/** The `key: value` lines of app-update.yml (electron-builder writes nothing nested). */
export function parseAppUpdateYml(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const m = /^([A-Za-z][\w]*):\s*(.*?)\s*$/.exec(line)
    if (m && m[2] !== '') out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

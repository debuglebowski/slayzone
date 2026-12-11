import type { FederationHubCredential } from '@slayzone/platform/hub-registry'
import { readBootConfig, resolveHubRegistry, toHubOrigin } from './boot-config'
import { getAllHubTokens } from './hub-tokens'

/**
 * Every hub this app is connected to, with its sign-in for each — the host side of
 * `AppDeps.federationHubs`. The local hub uses it to forward a `slay` call to
 * another hub (`/api/federation/*`), so the CLI reaches a project on any hub the
 * app shows without a sign-in of its own.
 *
 * Same sources as the renderer's connections (`app:get-hub-registry`,
 * `app:get-hub-tokens`): the registry in `client.boot.json`, the bearers in
 * `client.tokens.json`. Read per call, so a hub added or signed in to since boot
 * is reachable at once.
 */
export async function listFederationHubs(
  clientRoot: string,
  legacyRoot?: string
): Promise<FederationHubCredential[]> {
  const hubs = resolveHubRegistry(readBootConfig(clientRoot, legacyRoot))
  const tokens = await getAllHubTokens(clientRoot, legacyRoot)
  return hubs.map((hub) => {
    const remote = hub.kind === 'remote' && hub.url
    return {
      id: hub.id,
      kind: hub.kind,
      label: hub.label,
      origin: remote ? toHubOrigin(hub.url!) : null,
      token: remote ? (tokens[hub.id] ?? null) : null
    }
  })
}

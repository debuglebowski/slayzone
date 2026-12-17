/**
 * `direct.grant` / `direct.extend` / `direct.revoke` / `direct.reset` — one hub's door into the
 * computer's direct-link grant table (./grants). One table per hub connection, so
 * the hub key is fixed by WHICH link a frame arrived on, never by its params.
 *
 * @module computer/direct/handlers
 */
import {
  directExtendParamsSchema,
  directGrantParamsSchema,
  directResetParamsSchema,
  directRevokeParamsSchema,
  type DirectExtendResult,
  type DirectGrantResult,
  type DirectResetResult,
  type DirectRevokeResult,
  HubToComputerMethods
} from '@slayzone/computer-transport/shared'
import type { HubMethodTable } from '../handlers/types'
import type { DirectGrantStore } from './grants'

export function createDirectGrantHandlers(store: DirectGrantStore, hubKey: string): HubMethodTable {
  return {
    [HubToComputerMethods.directGrant]: async (raw): Promise<DirectGrantResult> => {
      store.grant(hubKey, directGrantParamsSchema.parse(raw))
      return { ok: true }
    },
    [HubToComputerMethods.directExtend]: async (raw): Promise<DirectExtendResult> => {
      const p = directExtendParamsSchema.parse(raw)
      return { extended: store.extend(hubKey, p.grantIds, p.ttlMs, p.notAfter) }
    },
    [HubToComputerMethods.directRevoke]: async (raw): Promise<DirectRevokeResult> => ({
      revoked: store.revoke(hubKey, directRevokeParamsSchema.parse(raw))
    }),
    [HubToComputerMethods.directReset]: async (raw): Promise<DirectResetResult> => ({
      dropped: store.reset(hubKey, directResetParamsSchema.parse(raw).keep)
    })
  }
}

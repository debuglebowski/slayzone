import { hubAllows } from '@slayzone/transport/client'
import type { ClientDiagnosticEventInput, ClientErrorEventInput } from '../shared'

/** The two calls, as any view's client carries them. */
interface DiagnosticsCalls {
  diagnostics?: {
    recordClientEvent?: { mutate(input: ClientDiagnosticEventInput): Promise<unknown> }
    recordClientError?: { mutate(input: ClientErrorEventInput): Promise<unknown> }
  }
}

/**
 * Send one diagnostics call when the hub would take it. A scoped (web) session's
 * scopes never include `diagnostics.*` (`scopes.ts`): calling anyway is only refused,
 * one `authz.denied` line in the hub's log per call (#164), so it is skipped.
 * Never throws, never waits: diagnostics never escalate.
 */
function send(client: object, path: string, call: () => Promise<unknown> | undefined): void {
  // Every view's client is the one path-based runtime client (`hubAllows`).
  void hubAllows(client as Parameters<typeof hubAllows>[0], path)
    .then((allowed) => (allowed ? call() : undefined))
    .catch(() => undefined) // also covers a client without the diagnostics router
}

/** `diagnostics.recordClientEvent` through `client` (any view's), when the hub takes it. */
export function recordClientEvent(client: object, input: ClientDiagnosticEventInput): void {
  send(client, 'diagnostics.recordClientEvent', () =>
    (client as DiagnosticsCalls).diagnostics?.recordClientEvent?.mutate(input)
  )
}

/** `diagnostics.recordClientError` through `client` (any view's), when the hub takes it. */
export function recordClientError(client: object, input: ClientErrorEventInput): void {
  send(client, 'diagnostics.recordClientError', () =>
    (client as DiagnosticsCalls).diagnostics?.recordClientError?.mutate(input)
  )
}

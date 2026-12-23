/** `ComputerTransportErrorCodes.unknownComputer` (computer-transport frames.ts). */
const NOT_CONNECTED = -32004

/**
 * The hub has no connection to the computer, so nothing was sent: the same request is
 * safe to make again once it connects. Not a connection lost midway (the request may
 * have run). Matched by name: this package does not depend on the transport.
 */
export function isComputerNotConnected(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'RpcError' &&
    (error as { code?: unknown }).code === NOT_CONNECTED
  )
}

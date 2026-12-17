/**
 * Moves whenever a write may have changed who owns a computer row (owner set, a
 * claim, a delete, a replacement, a local re-enroll collapse). A cache of "this user
 * owns this computer" keyed on it (`@slayzone/api` computer-access) drops its answers
 * the moment it moves, instead of waiting out its TTL.
 *
 * Process-local: the hub process that writes the row is the one that asks.
 *
 * @module computers/server/ownership-generation
 */

let generation = 0

export function computerOwnershipGeneration(): number {
  return generation
}

/** A computer's owner may have changed. Called by every such write in this package. */
export function computerOwnershipChanged(): void {
  generation++
}

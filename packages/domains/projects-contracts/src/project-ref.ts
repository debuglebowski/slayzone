/**
 * Which project a typed reference (`--project <name|id>`, a cross-hub move's
 * target) names. Precedence, first tier with any hit decides:
 *   1. exact id;
 *   2. exact name, any case — so "SlayZone" picks SlayZone even when
 *      "SlayZone Website" exists too;
 *   3. name contains it, any case;
 *   4. id prefix.
 * Several hits in the deciding tier = ambiguous (never a guess).
 */
export type ProjectRefMatch<P> =
  | { kind: 'match'; project: P }
  | { kind: 'ambiguous'; projects: P[] }
  | { kind: 'none' }

export function matchProjectRef<P extends { id: string; name: string }>(
  projects: readonly P[],
  ref: string
): ProjectRefMatch<P> {
  const needle = ref.trim()
  if (!needle) return { kind: 'none' }
  const lower = needle.toLowerCase()
  const tiers: Array<(p: P) => boolean> = [
    (p) => p.id === needle,
    (p) => p.name.toLowerCase() === lower,
    (p) => p.name.toLowerCase().includes(lower),
    (p) => p.id.startsWith(needle)
  ]
  for (const tier of tiers) {
    const hits = projects.filter(tier)
    if (hits.length === 1) return { kind: 'match', project: hits[0] }
    if (hits.length > 1) return { kind: 'ambiguous', projects: hits }
  }
  return { kind: 'none' }
}

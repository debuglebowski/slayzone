/**
 * The artifacts an ask references (`slay report ask --artifact <ref>`): each ref names one
 * of the asking task's artifacts — by id, id prefix or name, as the agent wrote it.
 */

export interface NamedArtifact {
  id: string
  title: string
}

const baseName = (s: string): string => s.split(/[\\/]/).pop() ?? s

/**
 * The task artifact `ref` names: its exact id, else the one artifact whose name is `ref`
 * (exact, then ignoring case, then by its file name: `out/diff.png` names `diff.png`),
 * else the one id the prefix (4+ characters) picks out. Null when none or ambiguous.
 */
export function resolveAskArtifact<A extends NamedArtifact>(
  ref: string,
  artifacts: readonly A[]
): A | null {
  const r = ref.trim()
  if (!r) return null
  const one = (xs: A[]): A | null => (xs.length === 1 ? xs[0] : null)
  const byId = artifacts.find((a) => a.id === r)
  if (byId) return byId
  const lower = r.toLowerCase()
  const exact = artifacts.filter((a) => a.title === r)
  if (exact.length) return one(exact)
  const caseless = artifacts.filter((a) => a.title.toLowerCase() === lower)
  if (caseless.length) return one(caseless)
  const file = baseName(lower)
  const byFile = artifacts.filter((a) => baseName(a.title.toLowerCase()) === file)
  if (byFile.length) return one(byFile)
  if (r.length < 4) return null
  return one(artifacts.filter((a) => a.id.startsWith(lower)))
}

/** An ask's refs, each with the artifact it names (null: not one of the task's). */
export function askArtifacts<A extends NamedArtifact>(
  refs: readonly string[],
  artifacts: readonly A[]
): { ref: string; artifact: A | null }[] {
  return refs.map((ref) => ({ ref, artifact: resolveAskArtifact(ref, artifacts) }))
}

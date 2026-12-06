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

/** A name shorter than this is too common to count as a mention ("md", "a.js"). */
const MIN_MENTION = 5

/**
 * What the Inbox previews beside an ask: the artifacts it names (`named`). When it names
 * none, the task's own — so the user still sees what the agent is working on — those the
 * ask's text mentions by file name first (in the order it mentions them), then the newest.
 * At most `max`.
 */
export function askContextArtifacts<A extends NamedArtifact & { updated_at?: string }>(
  ask: {
    question: string
    context: string | null
    options: readonly { title: string; description?: string | null }[]
    artifacts: readonly string[]
  },
  artifacts: readonly A[],
  max = 8
): { named: boolean; refs: { ref: string; artifact: A | null }[] } {
  if (ask.artifacts.length > 0) return { named: true, refs: askArtifacts(ask.artifacts, artifacts) }
  const text = [
    ask.question,
    ask.context ?? '',
    ...ask.options.flatMap((o) => [o.title, o.description ?? ''])
  ]
    .join('\n')
    .toLowerCase()
  const mentionAt = (a: A): number => {
    const name = baseName(a.title.toLowerCase())
    return name.length < MIN_MENTION ? -1 : text.indexOf(name)
  }
  const mentioned = artifacts
    .map((a) => ({ a, at: mentionAt(a) }))
    .filter((m) => m.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((m) => m.a)
  const rest = artifacts
    .filter((a) => !mentioned.includes(a))
    .sort((x, y) => (y.updated_at ?? '').localeCompare(x.updated_at ?? ''))
  return {
    named: false,
    refs: [...mentioned, ...rest].slice(0, max).map((a) => ({ ref: a.id, artifact: a }))
  }
}

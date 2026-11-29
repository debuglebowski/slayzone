/**
 * Pure helpers for showing who a task is assigned to (a hub user). Used by desktop's
 * `AssigneeBadge` and the mobile card, which must look the same. No DOM, no React:
 * this module sits behind the `@slayzone/tasks/board` entry.
 */

/** Up to two initials of a name or an email ("Ada Lovelace" → "AL", "ada@x.io" → "A"). */
export function initialsOf(name: string): string {
  const words = name
    .replace(/@.*$/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (words.length > 1) return (words[0][0] + words[words.length - 1][0]).toUpperCase()
  return (words[0]?.[0] ?? '?').toUpperCase()
}

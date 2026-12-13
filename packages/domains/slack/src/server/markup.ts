/**
 * Slack's message markup (https://api.slack.com/reference/surfaces/formatting) both
 * ways: what users type arrives with `<@U…>`, `<#C…|name>`, `<url|label>` and `&amp;`
 * escapes, which a task title or an agent prompt should read as plain text; what the
 * bot posts must escape `&`, `<` and `>`.
 */

/** Text for Slack: `&`, `<` and `>` escaped so they show as typed. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** A link in Slack's markup: `<url|label>`. The label is escaped; `|` is not allowed in it. */
export function slackLink(url: string, label: string): string {
  return `<${url}|${escapeSlack(label).replace(/\|/g, '¦')}>`
}

/**
 * Slack markup as plain text. `userName` names a `<@U…>` mention that carries no
 * label (it may be async: names come from `users.info`).
 */
export async function slackToPlain(
  text: string,
  userName: (userId: string) => Promise<string | undefined>
): Promise<string> {
  const parts: string[] = []
  let last = 0
  for (const match of text.matchAll(/<([^>]+)>/g)) {
    parts.push(text.slice(last, match.index))
    last = match.index + match[0].length
    const [target, label] = match[1].split('|', 2)
    if (target.startsWith('@')) {
      const name = label ?? (await userName(target.slice(1)).catch(() => undefined))
      parts.push(`@${name ?? target.slice(1)}`)
    } else if (target.startsWith('#')) {
      parts.push(`#${label ?? target.slice(1)}`)
    } else if (target.startsWith('!')) {
      // `<!here>`, `<!channel>`, `<!subteam^S…|@team>`, `<!date^…|fallback>`.
      parts.push(label ?? `@${target.slice(1).split('^')[0]}`)
    } else {
      const url = target.startsWith('mailto:') ? target.slice('mailto:'.length) : target
      parts.push(label && label !== url ? `${label} (${url})` : url)
    }
  }
  parts.push(text.slice(last))
  return parts.join('').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

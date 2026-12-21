/**
 * The grammar every Slack entry point shares: the `/slay` slash command, an
 * `@SlayZone` mention and a DM to the bot all read the same text.
 *
 *   (empty) | help                         → help
 *   run [-p|--project <project>] <instr.>  → start an agent on a temporary task
 *   link <project>                         → this channel's tasks go to <project>
 *   unlink                                 → this channel follows the main project again
 *   [-p|--project <project>] <title>       → a task in triage, assigned to the sender
 *
 * A project with spaces is quoted: `-p "SlayZone Deploy"`. A capture's first line is
 * the title, the rest its description.
 */

export type SlackCommand =
  | { kind: 'help' }
  | { kind: 'capture'; title: string; description?: string; project?: string }
  | { kind: 'run'; instruction: string; project?: string }
  | { kind: 'link'; project: string }
  | { kind: 'unlink' }
  | { kind: 'invalid'; reason: string }

/** A mention's text without the bot's own mention(s) in front. */
export function stripLeadingMentions(text: string): string {
  return text.replace(/^(\s*<@\w+(?:\|[^>]*)?>\s*)+/, '')
}

/** Reads `-p <project>` / `--project <project>` (optionally quoted) at the start. */
function takeProject(text: string): { project?: string; rest: string } | { error: string } {
  const flag = /^(?:-p|--project)(?:\s+|=)/.exec(text)
  if (!flag) return { rest: text }
  const after = text.slice(flag[0].length)
  const quoted = /^(["“”'])(.*?)["“”']\s*/s.exec(after)
  if (quoted) {
    const project = quoted[2].trim()
    if (!project) return { error: 'The project name is empty.' }
    return { project, rest: after.slice(quoted[0].length) }
  }
  const bare = /^(\S+)\s*/.exec(after)
  if (!bare) return { error: 'Name a project after -p.' }
  return { project: bare[1], rest: after.slice(bare[0].length) }
}

export function parseSlackCommand(input: string): SlackCommand {
  const text = input.trim()
  if (text === '' || /^help$/i.test(text)) return { kind: 'help' }

  if (/^unlink$/i.test(text)) return { kind: 'unlink' }
  const link = /^link(?:\s+|$)/i.exec(text)
  if (link) {
    const project = text
      .slice(link[0].length)
      .trim()
      .replace(/^["“”'](.*)["“”']$/s, '$1')
      .trim()
    if (!project) return { kind: 'invalid', reason: 'Name the project: `link <project>`.' }
    return { kind: 'link', project }
  }

  const run = /^run(?:\s+|$)/i.exec(text)
  if (run) {
    const taken = takeProject(text.slice(run[0].length).trim())
    if ('error' in taken) return { kind: 'invalid', reason: taken.error }
    const instruction = taken.rest.trim()
    if (!instruction)
      return { kind: 'invalid', reason: 'Say what the agent should do: `run <instruction>`.' }
    return { kind: 'run', instruction, project: taken.project }
  }

  const taken = takeProject(text)
  if ('error' in taken) return { kind: 'invalid', reason: taken.error }
  const body = taken.rest.trim()
  if (!body) return { kind: 'invalid', reason: 'Give the task a title.' }
  const [first, ...more] = body.split('\n')
  const description = more.join('\n').trim()
  return {
    kind: 'capture',
    title: first.trim(),
    description: description || undefined,
    project: taken.project
  }
}

export const HELP_TEXT = [
  '*SlayZone*',
  '• `/slay <title>` creates a task in Triage, assigned to you. Lines after the first become its description.',
  '• `/slay run <instruction>` starts an agent on a temporary task. It replies in this thread when it is done or needs you.',
  '• Add `-p <project>` (quote names with spaces) to pick the project. Otherwise the channel’s project is used, or the app’s main project.',
  '• `/slay link <project>` sends this channel’s tasks to that project; `/slay unlink` undoes it.',
  '• Mention `@SlayZone` in a thread, or DM it, with the same words. A thread mention gives the agent the thread.',
  '• On any message: ⋯ → *Create SlayZone task*.'
].join('\n')

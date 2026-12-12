import { Command } from 'commander'
import fs from 'node:fs'
import path from 'node:path'
import { PROVIDER_PATHS } from '@slayzone/ai-config/shared'
import type { CliProvider } from '@slayzone/ai-config/shared'
import { apiGet, apiPost } from '../api'
import { notifyApp } from '../db'

const INSTRUCTIONS = `\
# SlayZone Environment

You are an agent running inside a [SlayZone](https://slayzone.com) task. Other agents may be running in their own tasks in parallel, and a human or another agent can reach you through this terminal at any time.

## Interact with SlayZone

If useful, you have a toolbox for acting on SlayZone itself. You can:

- create and update tasks, and spawn sub-tasks with their own agents
- attach assets, run processes, open web panels, set up automations
- change your own task's state

The toolbox is the \`slay\` CLI. When you omit the task-id, most \`slay\` commands auto-resolve to your current task via \`$SLAYZONE_TASK_ID\` (always set in a task terminal). Trust the resolution: just run the command, don't check or echo the env vars, and pass an explicit task-id only when you deliberately target a different task. **Load the \`slay\` skill before running any \`slay\` command** — it holds the full reference of commands, flags, and domain-specific guides. Never guess subcommands or flags.

Never read or write SlayZone's own data (\`$SLAYZONE_ROOT\`, \`~/.slayzone\`, its SQLite databases) directly: the running app and its computers hold copies that a direct edit silently breaks. If \`slay\` cannot do something, stop and ask.

Prefer native file-editing tools for ordinary source changes. Use scripts when bulk transformations materially benefit from them. Formatters, generators, and package managers may write their normal outputs.

During a long turn you may post a progress line with \`slay report note "<text>"\` (optional, never required). When your turn ends, SlayZone shows the first line of your last message as the task's status.

## Task estimates

Keep these numbers set on your SlayZone task. They show on its card and order the user's queue. If unsure, give your best guess and correct it later. Never leave one unset because you are unsure.

1. Task size: how big the whole task is, from XS to XL. A person's estimate is kept.
   Set it when you understand the work (after planning, or by the end of your first turn). Set it again if the scope changes.
   \`slay tasks update --agent-task-size-estimate M\`

2. Task progress: how much of the whole task is done, from 0 to 100 (not of this turn).
   Set it when a milestone lands.
   \`slay tasks progress 40\`

3. Current turn time: how long until this turn ends, counted from now.
   Set it at the start of every turn that will take more than 5 minutes. Set it again if it will take longer than you said.
   \`slay tasks update --current-turn-time-estimate 20m\`

4. Next turn time: how long you will work alone after the user answers.
   Set it just before you stop to wait for the user (a question, a plan to approve, a permission). Skip it if their answer only needs a short reply from you.
   \`slay tasks update --next-turn-time-estimate 45m\`

Write each time as minutes (\`20m\`) or hours (\`1.5h\`). It must be between 1 minute and 24 hours.
`

type SkillStats = { installed: number; updated: number; skipped: number }

interface SyncedSkill {
  slug: string
  name: string
  content: string
  action: 'installed' | 'updated'
}

interface InstallSkillsResponse {
  project: { id: string; name: string; path: string | null }
  providers: CliProvider[]
  stats: SkillStats
  skills: SyncedSkill[]
}

function writeInstructionsToDisk(projectPath: string, providers: CliProvider[]): string[] {
  const filenames = new Set<string>()
  for (const p of providers) {
    const f = PROVIDER_PATHS[p]?.rootInstructions
    if (f) filenames.add(f)
  }
  const written: string[] = []
  for (const filename of filenames) {
    const filePath = path.join(projectPath, filename)
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : ''
    const prefix = existing && !existing.endsWith('\n') ? '\n' : ''
    fs.appendFileSync(filePath, prefix + INSTRUCTIONS, 'utf-8')
    written.push(filename)
  }
  return written
}

/**
 * Mirror the skills the hub just wrote into each provider's on-disk skills dir.
 *
 * Only meaningful on the machine that owns the project checkout, so it is gated
 * on `projectPath` existing HERE — a CLI talking to a hub elsewhere has no
 * checkout to write into, and the skills are read from the hub's database anyway.
 * The gate is the natural one: it was already conditional on `projectPath`.
 */
function writeSkillsToDisk(
  projectPath: string,
  providers: CliProvider[],
  skills: SyncedSkill[]
): void {
  for (const provider of providers) {
    const mapping = PROVIDER_PATHS[provider]
    if (!mapping?.skillsDir) continue
    for (const skill of skills) {
      const filePath = path.join(projectPath, mapping.skillsDir, skill.slug, 'SKILL.md')
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, skill.content, 'utf-8')
    }
  }
}

function logSkillStats(stats: SkillStats, projectName: string): void {
  if (stats.installed + stats.updated > 0) {
    const parts: string[] = []
    if (stats.installed > 0) parts.push(`installed ${stats.installed}`)
    if (stats.updated > 0) parts.push(`updated ${stats.updated}`)
    if (stats.skipped > 0) parts.push(`${stats.skipped} unchanged`)
    console.log(`\n${parts.join(', ')} for "${projectName}"`)
  } else {
    console.log(`All ${stats.skipped} skills up to date for "${projectName}"`)
  }
}

/**
 * The project this invocation targets: `--project <name|id>` resolved by the hub
 * (`resolveProjectRef`), else inferred from $PWD by the hub
 * (`resolveProjectByPath`). Both replace direct reads of the `projects` table.
 *
 * Inferred from $PWD, the hub also says which project folder contains it — the
 * folder on THIS computer, which is where local files belong. (A project's folder
 * is per computer; the hub's single answer for `--project` is the one on the
 * computer it uses for the project, which need not be this one.)
 */
async function resolveTargetProject(
  explicit?: string
): Promise<{ ref: string; localFolder: string | null }> {
  if (explicit) return { ref: explicit, localFolder: null }
  const { data } = await apiGet<{ ok: true; data: { id: string; name: string; path: string } }>(
    `/api/projects/resolve-by-path?path=${encodeURIComponent(process.cwd())}`
  )
  return { ref: data.id, localFolder: data.path }
}

/**
 * `slay init` / `slay init skills`.
 *
 * Split by ownership:
 *  - HUB STATE (project resolution, provider set, the `ai_config_items` skill rows
 *    and their `installedVersion` content-hash comparison) → POST
 *    /api/projects/:id/skills. All of it used to run here against the hub's SQLite
 *    file, which made `slay init` local-only. The hash comparison moved WITH the
 *    write on purpose — left here it would be hashing against rows a remote CLI
 *    can no longer read.
 *  - LOCAL FILES (root instructions + `<skillsDir>/<slug>/SKILL.md`) stay here,
 *    gated on the project's configured path existing on THIS machine. Against a
 *    remote hub those branches simply don't fire; the skill records are still
 *    installed, and they are what the hub reads from anyway.
 */
async function runInstall(opts: {
  writeInstructions: boolean
  project?: string
  path?: string
}): Promise<void> {
  const explicitPath = opts.path ? path.resolve(opts.path) : null
  if (explicitPath && !fs.statSync(explicitPath).isDirectory()) {
    throw new Error(`Not a directory: ${explicitPath}`)
  }
  const { ref: projectRef, localFolder } = await resolveTargetProject(opts.project)

  const { data } = await apiPost<{ ok: true; data: InstallSkillsResponse }>(
    `/api/projects/${encodeURIComponent(projectRef)}/skills`,
    {}
  )
  const { project, providers, stats, skills } = data

  // An explicit local path wins over the project folder on another computer.
  // A path only means something if it exists HERE: the folder that contains $PWD
  // when that is how the project was found, else the hub's answer — which may be a
  // folder on another computer, and is then skipped.
  const candidate = explicitPath ?? localFolder ?? project.path
  const localPath = candidate && fs.existsSync(candidate) ? candidate : null

  if (opts.writeInstructions && localPath) {
    const written = writeInstructionsToDisk(localPath, providers)
    for (const f of written) console.log(`  Appended instructions to ${f}`)
  }

  // Per-skill lines are the CLI's own output; the hub supplies which skills
  // changed and how (`action`), since installs and updates interleave in registry
  // order and the counts alone can't attribute a line to a skill.
  for (const skill of skills) {
    console.log(`  ${skill.action === 'installed' ? 'Installed' : 'Updated'} ${skill.name}`)
  }

  if (localPath && skills.length > 0) writeSkillsToDisk(localPath, providers, skills)

  if (stats.installed + stats.updated > 0) await notifyApp()
  logSkillStats(stats, project.name)
}

/**
 * `--project` as commander actually delivers it.
 *
 * `init` and `init skills` BOTH declare `-p, --project` (so it shows in each
 * one's `--help`). Commander parses the parent's options first, so in
 * `slay init skills --project X` the PARENT consumes the flag and the
 * subcommand's own `opts()` comes back empty — `slay init skills --project X`
 * silently ignored the project and fell back to cwd inference. `optsWithGlobals()`
 * merges the ancestor values in, so the flag resolves wherever it was captured.
 */
function installOpts(command: Command): { project?: string; path?: string } {
  const { project, path } = command.optsWithGlobals<{ project?: string; path?: string }>()
  return { project, path }
}

export function initCommand(): Command {
  const cmd = new Command('init')
    .description('Bootstrap SlayZone agent config (instructions + skills) for the current project')
    .option('-p, --project <name|id>', 'Project name or ID (defaults to project resolved from cwd)')
    .option('--path <directory>', 'Local directory for instructions and skills')
    .showSuggestionAfterError(true)
    .showHelpAfterError(true)
    .action((_opts, command: Command) =>
      runInstall({ writeInstructions: true, ...installOpts(command) })
    )

  cmd
    .command('instructions')
    .description('Print CLAUDE.md / AGENTS.md template')
    .action(() => {
      process.stdout.write(INSTRUCTIONS)
    })

  cmd
    .command('skills')
    .description('Install all built-in slay skills for the current project')
    .option('-p, --project <name|id>', 'Project name or ID (defaults to project resolved from cwd)')
    .option('--path <directory>', 'Local directory for instructions and skills')
    .action((_opts, command: Command) =>
      runInstall({ writeInstructions: false, ...installOpts(command) })
    )

  return cmd
}

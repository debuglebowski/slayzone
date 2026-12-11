import { z } from 'zod'
import { count, defineTool, reply, resolveTask, ToolFailure, type AppToolContext } from '../kit'

/**
 * A task's artifacts (its files: specs, notes, plans): list, read, write. The routes
 * `slay tasks artifacts …` uses. Text only: an image or other binary file is listed but
 * not read.
 */

interface ArtifactRow {
  id: string
  title: string
  render_mode?: string | null
  folder_id?: string | null
  updated_at?: string
}

const MAX_READ = 50_000
const BINARY_MODES = new Set(['image', 'pdf', 'video', 'audio', 'archive', 'font'])

const taskRef = z
  .string()
  .min(1)
  .describe('The task: words from its title, or its id (a prefix is enough)')

async function artifactsOf(ctx: AppToolContext, taskId: string): Promise<ArtifactRow[]> {
  const data = await ctx.api<{ artifacts: ArtifactRow[] }>({
    method: 'GET',
    path: `/api/tasks/${taskId}/artifacts`
  })
  return data.artifacts
}

/** An artifact of the task by id prefix or (part of) its title. */
function pick(artifacts: ArtifactRow[], ref: string): ArtifactRow | undefined {
  const words = ref.trim().toLowerCase()
  const byId = artifacts.filter((a) => a.id.startsWith(ref.trim()))
  if (byId.length === 1) return byId[0]
  const exact = artifacts.filter((a) => a.title.toLowerCase() === words)
  if (exact.length === 1) return exact[0]
  const partial = artifacts.filter((a) => a.title.toLowerCase().includes(words))
  if (partial.length === 1) return partial[0]
  if (partial.length > 1)
    throw new ToolFailure(
      `Several files match "${ref}": ${partial.map((a) => a.title).join(', ')}. Which one?`,
      409
    )
  return undefined
}

export const artifactsList = defineTool({
  name: 'artifacts_list',
  title: "List a task's files",
  description: "List a task's artifacts: the specs, notes, plans and other files attached to it.",
  input: { task: taskRef },
  hints: { readOnly: true },
  run: async ({ task }, ctx) => {
    const ref = await resolveTask(ctx, task)
    const artifacts = await artifactsOf(ctx, ref.id)
    return reply(
      artifacts.length
        ? `"${ref.title}" has ${count(artifacts.length, 'file')}: ${artifacts.map((a) => a.title).join(', ')}.`
        : `"${ref.title}" has no files.`,
      artifacts.map((a) => ({
        id: a.id,
        title: a.title,
        kind: a.render_mode ?? null,
        updated: a.updated_at
      }))
    )
  }
})

export const artifactsRead = defineTool({
  name: 'artifacts_read',
  title: 'Read a task file',
  description: "Read one of a task's text files (by its name or id).",
  input: {
    task: taskRef,
    file: z.string().min(1).describe("The file's name (or part of it), or its id")
  },
  hints: { readOnly: true },
  run: async ({ task, file }, ctx) => {
    const ref = await resolveTask(ctx, task)
    const artifact = pick(await artifactsOf(ctx, ref.id), file)
    if (!artifact) throw new ToolFailure(`"${ref.title}" has no file "${file}".`, 404)
    if (BINARY_MODES.has(artifact.render_mode ?? ''))
      throw new ToolFailure(`"${artifact.title}" is not a text file; open it in SlayZone.`)
    // Only the bytes that can be shown (a character is at most 4 UTF-8 bytes).
    const res = await ctx.raw({
      method: 'GET',
      path: `/api/artifacts/${artifact.id}/content`,
      headers: { range: `bytes=0-${MAX_READ * 4 - 1}` }
    })
    // 416: an empty file has no byte 0.
    if (res.status >= 400 && res.status !== 416) {
      throw new ToolFailure(`Could not read "${artifact.title}".`, res.status)
    }
    const body = res.status === 416 ? '' : res.text
    const cut = body.length > MAX_READ
    return reply(
      `"${artifact.title}"${cut ? ` (first ${MAX_READ} characters)` : ''}:\n\n${cut ? body.slice(0, MAX_READ) : body}`
    )
  }
})

export const artifactsWrite = defineTool({
  name: 'artifacts_write',
  title: 'Write a task file',
  description:
    'Write a text file into a task: a new one, or replace one with the same name (its old version is kept in its history). Use a name with an extension, e.g. spec.md.',
  input: {
    task: taskRef,
    file: z.string().min(1).describe('The file name, e.g. "notes.md"'),
    content: z.string().describe('The whole text')
  },
  hints: { readOnly: false, destructive: false, idempotent: true },
  run: async ({ task, file, content }, ctx) => {
    const ref = await resolveTask(ctx, task)
    const existing = (await artifactsOf(ctx, ref.id)).find(
      (a) => a.title.toLowerCase() === file.trim().toLowerCase()
    )
    if (existing) {
      await ctx.api({ method: 'PUT', path: `/api/artifacts/${existing.id}/content`, text: content })
      return reply(`Updated "${existing.title}" on "${ref.title}".`, { id: existing.id })
    }
    const created = await ctx.api<{ id: string; title: string }>({
      method: 'POST',
      path: '/api/artifacts',
      body: { taskId: ref.id, title: file.trim(), content }
    })
    return reply(`Added "${created.title}" to "${ref.title}".`, { id: created.id })
  }
})

export const ARTIFACT_TOOLS = [artifactsList, artifactsRead, artifactsWrite]

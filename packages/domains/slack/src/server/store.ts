import type { SlayzoneDb } from '@slayzone/platform'
import type { SlackChannelLink } from '../index'

/**
 * The Slack app's hub state (migration v265, plus settings rows under `slack:`,
 * which the settings API never serves). Tokens are not here: they are integration
 * credentials (`@slayzone/integrations/server`), encrypted with the hub's key ring.
 */

export const SLACK_BOT_TOKEN_REF = 'slack:bot-token'
export const SLACK_APP_TOKEN_REF = 'slack:app-token'
const MAIN_PROJECT_KEY = 'slack:main_project_id'

export async function getMainProjectId(db: SlayzoneDb): Promise<string | null> {
  const row = await db.get<{ value: string }>(
    `SELECT s.value FROM settings s JOIN projects p ON p.id = s.value WHERE s.key = ?`,
    [MAIN_PROJECT_KEY]
  )
  return row?.value ?? null
}

export async function setMainProjectId(db: SlayzoneDb, projectId: string | null): Promise<void> {
  if (projectId === null) {
    await db.run('DELETE FROM settings WHERE key = ?', [MAIN_PROJECT_KEY])
    return
  }
  await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
    MAIN_PROJECT_KEY,
    projectId
  ])
}

export async function getChannelProjectId(
  db: SlayzoneDb,
  channelId: string
): Promise<string | null> {
  const row = await db.get<{ project_id: string }>(
    'SELECT project_id FROM slack_channel_projects WHERE channel_id = ?',
    [channelId]
  )
  return row?.project_id ?? null
}

export async function linkChannel(
  db: SlayzoneDb,
  link: { channelId: string; channelName: string | null; projectId: string; userId: string | null }
): Promise<void> {
  await db.run(
    `INSERT INTO slack_channel_projects (channel_id, channel_name, project_id, linked_by_user_id)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(channel_id) DO UPDATE SET channel_name = excluded.channel_name,
       project_id = excluded.project_id, linked_by_user_id = excluded.linked_by_user_id,
       linked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [link.channelId, link.channelName, link.projectId, link.userId]
  )
}

/** True when a link was removed. */
export async function unlinkChannel(db: SlayzoneDb, channelId: string): Promise<boolean> {
  const { changes } = await db.run('DELETE FROM slack_channel_projects WHERE channel_id = ?', [
    channelId
  ])
  return changes > 0
}

export async function listChannelLinks(db: SlayzoneDb): Promise<SlackChannelLink[]> {
  const rows = await db.all<{
    channel_id: string
    channel_name: string | null
    project_id: string
    project_name: string | null
    linked_at: string
  }>(
    `SELECT l.channel_id, l.channel_name, l.project_id, p.name AS project_name, l.linked_at
     FROM slack_channel_projects l LEFT JOIN projects p ON p.id = l.project_id
     ORDER BY l.channel_name COLLATE NOCASE, l.channel_id`
  )
  return rows.map((r) => ({
    channelId: r.channel_id,
    channelName: r.channel_name,
    projectId: r.project_id,
    projectName: r.project_name,
    linkedAt: r.linked_at
  }))
}

export interface SlackRun {
  taskId: string
  channelId: string
  threadTs: string
  slackUserId: string
  /** The last Needs-you kind reported to the thread (null: none yet). */
  notifiedKind: string | null
}

export async function recordRun(
  db: SlayzoneDb,
  run: Omit<SlackRun, 'notifiedKind'>
): Promise<void> {
  await db.run(
    `INSERT OR REPLACE INTO slack_runs (task_id, channel_id, thread_ts, slack_user_id) VALUES (?, ?, ?, ?)`,
    [run.taskId, run.channelId, run.threadTs, run.slackUserId]
  )
}

export async function findRun(db: SlayzoneDb, taskId: string): Promise<SlackRun | null> {
  const row = await db.get<{
    task_id: string
    channel_id: string
    thread_ts: string
    slack_user_id: string
    notified_kind: string | null
  }>('SELECT * FROM slack_runs WHERE task_id = ?', [taskId])
  return row
    ? {
        taskId: row.task_id,
        channelId: row.channel_id,
        threadTs: row.thread_ts,
        slackUserId: row.slack_user_id,
        notifiedKind: row.notified_kind
      }
    : null
}

export async function markRunNotified(
  db: SlayzoneDb,
  taskId: string,
  kind: string | null
): Promise<void> {
  await db.run('UPDATE slack_runs SET notified_kind = ? WHERE task_id = ?', [kind, taskId])
}

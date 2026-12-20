/**
 * The background half of push notifications: a hub's `attention-cleared` push (the
 * task left Needs you: out of the Needs you rules — Back to Todo —, its agent working
 * again, the blocker answered, snoozed, blocked, archived, deleted) wakes the app, which drops
 * that task's notification and updates the badge (`tray.ts`). iOS delivers these at
 * its discretion and not at all to an app the user swiped away; the open app's own
 * check (`PushProvider`) catches up then.
 *
 * Defined at module scope, imported by the app's entry (`index.ts`) before anything
 * else: a push may launch the bundle headless, with no screen ever rendered.
 */
import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { applyTrayPlan, presentedNotifications } from './push-device'
import { parseTaskPayload, planTray } from './tray'

export const PUSH_BACKGROUND_TASK = 'slayzone-push-background'

export async function onBackgroundPush(payload: unknown): Promise<boolean> {
  const data = parseTaskPayload(payload)
  if (data?.kind !== 'attention-cleared') return false
  const { taskId, hubRef } = data
  if (typeof taskId !== 'string' || typeof hubRef !== 'string') return false
  const plan = planTray(
    await presentedNotifications(),
    (t) => !(t.taskId === taskId && t.hubRef === hubRef)
  )
  await applyTrayPlan(plan)
  return plan.dismiss.length > 0
}

TaskManager.defineTask<Notifications.NotificationTaskPayload>(
  PUSH_BACKGROUND_TASK,
  async ({ data, error }) => {
    if (error) return Notifications.BackgroundNotificationTaskResult.Failed
    try {
      return (await onBackgroundPush(data))
        ? Notifications.BackgroundNotificationTaskResult.NewData
        : Notifications.BackgroundNotificationTaskResult.NoData
    } catch {
      return Notifications.BackgroundNotificationTaskResult.Failed
    }
  }
)

void Notifications.registerTaskAsync(PUSH_BACKGROUND_TASK).catch(() => undefined)

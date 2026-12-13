/** The message shortcut's id: the manifest declares it, the hub answers it. */
export const SLACK_SHORTCUT_CALLBACK_ID = 'slayzone_create_task'

/**
 * The SlayZone Slack app's manifest (YAML). Settings › Hub › Slack shows it with Copy:
 * api.slack.com/apps → Create New App → From a manifest → paste. Socket Mode: the hub
 * dials out to Slack, so the app needs no request URLs and the hub no public address.
 *
 * Bot scopes, by what needs them: `commands` (/slay, the shortcut); `chat:write`,
 * `chat:write.public` (replies, also in public channels the bot was not invited to);
 * `app_mentions:read`, `im:history` (@SlayZone and DMs); `users:read`,
 * `users:read.email` (who asks, matched to a hub account by email); the `*:history` and
 * `*:read` scopes (a thread's text for a run's prompt, channel names).
 */
export const SLACK_APP_MANIFEST = `display_information:
  name: SlayZone
  description: Create SlayZone tasks and start agents from Slack.
  background_color: "#14141a"
features:
  bot_user:
    display_name: SlayZone
    always_online: true
  app_home:
    home_tab_enabled: false
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
  slash_commands:
    - command: /slay
      description: Create a SlayZone task, or start an agent with "run"
      usage_hint: "[run] [-p project] <title or instruction>"
      should_escape: false
  shortcuts:
    - name: Create SlayZone task
      type: message
      callback_id: ${SLACK_SHORTCUT_CALLBACK_ID}
      description: Turn this message into a task in your Inbox
oauth_config:
  scopes:
    bot:
      - commands
      - chat:write
      - chat:write.public
      - app_mentions:read
      - im:history
      - users:read
      - users:read.email
      - channels:history
      - groups:history
      - mpim:history
      - channels:read
      - groups:read
      - im:read
      - mpim:read
settings:
  event_subscriptions:
    bot_events:
      - app_mention
      - message.im
  interactivity:
    is_enabled: true
  org_deploy_enabled: false
  socket_mode_enabled: true
  token_rotation_enabled: false
`

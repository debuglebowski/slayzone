# The Slack app

A hub runs its own Slack app (`packages/domains/slack`). People in the Slack workspace
add tasks and start agents on that hub, as their hub account.

## What it does

| In Slack | On the hub |
| --- | --- |
| `/slay <title>` (lines after the first: description) | A task in the sender's Inbox |
| ⋯ on a message → *Create SlayZone task* | A task from that message, with its link |
| `/slay run <instruction>` | A temporary task whose chat agent starts on the project's default computer. Its prompt holds the instruction, who asked, the channel, the thread's link and text. The bot posts in the thread when the agent finishes, needs input or stops on an error. |
| `@SlayZone …` in a channel or thread, or a DM | The same commands. A mention in a thread gives a run that thread. |
| `/slay link <project>` / `/slay unlink` | The channel's tasks go to that project |
| `/slay` or `/slay help` | The commands |

The project: `-p <project>` (quote names with spaces), else the channel's linked project,
else the main project set in Settings.

## Who may do what

A Slack user acts as the hub account with the same email (`users:read.email`). No
account, a disabled account, or no access: the bot says so and does nothing.

- Add a task: edit access to the project.
- Run an agent: may run agents in the project.
- Link or unlink a channel: manage access to the project (and to the one it was linked to).
- Set up the app (tokens, main project, unlink from Settings): hub admins.

The app runs only on a hub with sign-in (`SLAYZONE_HUB_REQUIRE_LOGIN=1`). On a hub
without it, everyone in the Slack workspace would act as its owner, so it refuses and
Settings says why. It also stays off where integrations are off.

A run's agent starts with the user's own chat settings (agent, model), but never in
bypass mode: nobody watches it, and its prompt holds the thread, which anyone in the
channel can write. A Claude agent runs in auto mode (it reviews each action and refuses
risky ones). A Codex agent keeps its starting mode, with full access lowered to
auto-accept edits.

## Set it up

1. Settings › Hubs › the hub › **Slack** → *Copy manifest*.
2. api.slack.com/apps → Create New App → From a manifest → the workspace → paste.
3. Basic Information → App-Level Tokens → Generate, scope `connections:write` → the
   app-level token (`xapp-…`).
4. Install App → Install to Workspace → the Bot User OAuth Token (`xoxb-…`).
5. Paste both in the Slack tab. The hub checks them with Slack, stores them encrypted
   (integration credentials), and connects.
6. Pick the main project. Invite `@SlayZone` to private channels it should answer in.

Socket Mode: the hub dials out to Slack, so it needs no public address and the app no
request URLs.

## Where things live

- Tokens: `settings` as integration credentials (`slack:bot-token`, `slack:app-token`).
- Main project: setting `slack:main_project_id`.
- Channel links: `slack_channel_projects` (v265); deleted with their project.
- Runs (which thread to report to): `slack_runs` (v265); deleted with their task.

## Limits

- Task links are `slayzone://task/<id>`: they open the desktop app.
- A run's task is temporary: it goes once opened and closed in the app, like any other.
- A run's message quotes the agent's last reply (its answer or question), up to 1,500 characters.

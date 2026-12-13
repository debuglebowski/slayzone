import { expect, test } from 'vitest'
import { SLACK_APP_MANIFEST, SLACK_SHORTCUT_CALLBACK_ID } from './manifest'

test('the manifest declares what the hub answers, over Socket Mode', () => {
  expect(SLACK_APP_MANIFEST).toContain('    - command: /slay\n')
  expect(SLACK_APP_MANIFEST).toContain(`      callback_id: ${SLACK_SHORTCUT_CALLBACK_ID}\n`)
  expect(SLACK_APP_MANIFEST).toContain('  socket_mode_enabled: true\n')
  for (const event of ['app_mention', 'message.im'])
    expect(SLACK_APP_MANIFEST).toContain(`      - ${event}\n`)
  for (const scope of [
    'commands',
    'chat:write',
    'users:read.email',
    'channels:history',
    'im:history'
  ])
    expect(SLACK_APP_MANIFEST).toContain(`      - ${scope}\n`)
  // Tabs or a missing indent would make Slack refuse the paste.
  expect(SLACK_APP_MANIFEST).not.toContain('\t')
})

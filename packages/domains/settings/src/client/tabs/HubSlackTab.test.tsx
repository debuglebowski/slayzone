// @vitest-environment jsdom
/** Settings › Hub › Slack: who may set it up, the tokens form, the main project, links. */
import { afterEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createTrpcTest, type TestProcedure } from '@slayzone/transport/testing'
import type { SlackChannelLink, SlackStatus } from '@slayzone/slack'
import { HubSlackTab } from './HubSlackTab'

afterEach(cleanup)

function show(procedures: Record<string, TestProcedure>, features = ['slack-app']) {
  const { wrapper } = createTrpcTest({
    procedures: {
      'hub.describe': () => ({ features }),
      'hub.users.access': () => ({ canManage: true }),
      'projects.list': () => [
        { id: 'p-main', name: 'Main' },
        { id: 'p-dev', name: 'SlayZone Deploy' }
      ],
      'slack.channelLinks': () => [],
      ...procedures
    }
  })
  render(<HubSlackTab />, { wrapper })
}

const unconfigured: SlackStatus = { state: { kind: 'unconfigured' }, mainProjectId: null }

test('an older hub has no Slack app: the tab says to update it, and calls nothing', async () => {
  show({}, [])
  expect((await screen.findByTestId('hub-slack-unsupported')).textContent).toContain(
    'Update the hub'
  )
})

test('only an admin sets it up', async () => {
  show({ 'hub.users.access': () => ({ canManage: false }) })
  expect(await screen.findByTestId('hub-slack-not-admin')).toBeTruthy()
})

test('not set up: the steps, then both tokens, checked by the hub; its refusal shows', async () => {
  const sent: unknown[] = []
  let status = unconfigured
  show({
    'slack.status': () => status,
    'slack.setTokens': (input) => {
      sent.push(input)
      if (sent.length === 1) throw new Error('Slack refused the bot token (invalid_auth).')
      status = { state: { kind: 'connecting' }, mainProjectId: null }
      return null
    }
  })
  expect(await screen.findByTestId('hub-slack-copy-manifest')).toBeTruthy()
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
  fireEvent.change(screen.getByLabelText('Bot token'), { target: { value: 'xoxb-1' } })
  expect(save.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('App-level token'), { target: { value: 'xapp-1' } })
  fireEvent.click(save)
  expect((await screen.findByRole('alert')).textContent).toContain('Slack refused the bot token')
  fireEvent.click(save)
  expect((await screen.findByTestId('hub-slack-state')).textContent).toBe('Connecting to Slack…')
  expect(sent).toEqual([
    { botToken: 'xoxb-1', appToken: 'xapp-1' },
    { botToken: 'xoxb-1', appToken: 'xapp-1' }
  ])
  expect(screen.queryByTestId('hub-slack-tokens')).toBeNull()
})

test('connected: its workspace, the main project, and linked channels to unlink', async () => {
  const unlinked: unknown[] = []
  let links: SlackChannelLink[] = [
    {
      channelId: 'C1',
      channelName: 'deploy',
      projectId: 'p-dev',
      projectName: 'SlayZone Deploy',
      linkedAt: '2026-12-13T10:00:00.000Z'
    }
  ]
  show({
    'slack.status': () => ({
      state: { kind: 'connected', since: 1, team: 'https://acme.slack.com/', botUserId: 'U1' },
      mainProjectId: 'p-main'
    }),
    'slack.channelLinks': () => links,
    'slack.unlinkChannel': (input) => {
      unlinked.push(input)
      links = []
      return null
    }
  })
  expect((await screen.findByTestId('hub-slack-state')).textContent).toBe(
    'Connected to acme.slack.com'
  )
  // The project names come in their own query.
  await waitFor(() =>
    expect(screen.getByTestId('hub-slack-main-project').textContent).toContain('Main')
  )
  expect(await screen.findByText('#deploy')).toBeTruthy()
  expect(screen.getByText('→ SlayZone Deploy')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Unlink' }))
  expect(await screen.findByText('No channel linked.')).toBeTruthy()
  expect(unlinked).toEqual([{ channelId: 'C1' }])
})

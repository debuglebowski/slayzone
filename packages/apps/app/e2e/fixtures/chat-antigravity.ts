/**
 * Antigravity chat e2e harness: real `antigravity-chat` turns through the real
 * UI against `packages/shared/test-utils/fake-antigravity/fake-agy.mjs`.
 *
 * Overrides `SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR` with a temp directory holding
 * an executable `agy` wrapper that runs `fake-agy.mjs`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, newRuntimeDir, test as base } from './electron'
import { closeAllTaskTabs } from './terminal'
import { chatDb, openChatTaskCore, type ChatEventRow, type ChatTaskCore } from './chat-task-core'

export { expect, type ChatEventRow }

const FAKE_AGY_SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../shared/test-utils/fake-antigravity/fake-agy.mjs'
)

interface FakeAgyEnv {
  binDir: string
  spawnLog: string
  waitForSpawnCount(count: number, timeoutMs?: number): Promise<void>
  spawnCount(): number
}

function createFakeAgyEnv(): FakeAgyEnv {
  const root = newRuntimeDir('fake-agy')
  const binDir = path.join(root, 'bin')
  const spawnLog = path.join(root, 'spawns.log')
  fs.mkdirSync(binDir, { recursive: true })
  const wrapperPath = path.join(binDir, 'agy')
  const wrapper = [
    '#!/usr/bin/env bash',
    `echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> ${JSON.stringify(spawnLog)}`,
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_AGY_SCRIPT)} "$@"`
  ].join('\n')
  fs.writeFileSync(wrapperPath, `${wrapper}\n`, { mode: 0o755 })

  const spawnCount = (): number => {
    if (!fs.existsSync(spawnLog)) return 0
    return fs
      .readFileSync(spawnLog, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0).length
  }

  return {
    binDir,
    spawnLog,
    spawnCount,
    async waitForSpawnCount(count: number, timeoutMs = 15_000) {
      await expect.poll(spawnCount, { timeout: timeoutMs }).toBeGreaterThanOrEqual(count)
    }
  }
}

export interface AntigravityChatTask extends ChatTaskCore<'antigravity-chat'> {
  storedConversationId(): Promise<string | null>
}

export interface OpenAntigravityChatTaskOpts {
  title: string
  conversationId?: string
  seedEvents?: Array<Record<string, unknown>>
  spawn?: 'on-open' | 'on-send'
}

export interface AntigravityChatHarness {
  fake: FakeAgyEnv
  openTask(opts: OpenAntigravityChatTaskOpts): Promise<AntigravityChatTask>
}

type Fixtures = { antigravityChat: AntigravityChatHarness }
type WorkerFixtures = { fakeAgy: FakeAgyEnv }

let projectSeq = 0

export const test = base.extend<Fixtures, WorkerFixtures>({
  fakeAgy: [
    async ({}, use) => {
      await use(createFakeAgyEnv())
    },
    { scope: 'worker' }
  ],

  appExtraEnv: [
    async ({ fakeAgy }, use) => {
      await use({ SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: fakeAgy.binDir })
    },
    { scope: 'worker' }
  ],

  antigravityChat: async ({ mainWindow: page, electronApp, fakeAgy }, use) => {
    const db = chatDb(electronApp)

    const harness: AntigravityChatHarness = {
      fake: fakeAgy,

      async openTask(opts) {
        await closeAllTaskTabs(page)
        const spawnsBefore = fakeAgy.spawnCount()
        projectSeq += 1
        const core = await openChatTaskCore({
          page,
          electronApp,
          db,
          mode: 'antigravity-chat',
          repoName: `antigravity-chat-${projectSeq}-${Date.now()}`,
          project: { name: `Antigravity chat ${projectSeq}`, color: '#8b5cf6' },
          title: opts.title,
          conversationId: opts.conversationId,
          seedEvents: opts.seedEvents,
          spawn: opts.spawn,
          waitForFirstRun: () => fakeAgy.waitForSpawnCount(spawnsBefore + 1)
        })
        return {
          ...core,
          async storedConversationId() {
            const config = await page.evaluate(
              (tabId) =>
                window.getTrpcVanillaClient().chat.testProviderConfig.query({ tabId }) as Promise<{
                  chatConversationId?: string | null
                }>,
              core.tabId
            )
            return config.chatConversationId ?? null
          }
        }
      }
    }

    await use(harness)
  }
})

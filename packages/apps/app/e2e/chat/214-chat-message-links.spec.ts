/**
 * Links in an agent's answer open in-app and never navigate the app window, and web
 * links render as chips (favicon/kind + short form) in both the answer and the prompt.
 * Before: a file-path link loaded the dev server at that path in place of the
 * app, and `artifact:` / `slayzone://task/` links were blanked to `href=""`,
 * so a click reloaded the app.
 */
import type { Page } from '@playwright/test'
import { resetApp, seed } from '../fixtures/electron'
import { expect, reply, test } from '../fixtures/chat'

interface TabWindow {
  __slayzone_tabStore: {
    getState: () => { tabs: Array<{ type: string; taskId?: string }>; activeTabIndex: number }
  }
}

const activeTaskId = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => {
    const s = (window as unknown as TabWindow).__slayzone_tabStore.getState()
    return s.tabs[s.activeTabIndex]?.taskId
  })

test.describe('Chat message links', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('file, artifact and task links open in-app; the window stays on the app', async ({
    chat,
    mainWindow
  }) => {
    const appUrl = mainWindow.url()
    // The links need ids that only exist once the task does: the agent answers
    // with the user's message, which carries them.
    const t = await chat.openTask({
      title: 'Chat links',
      repoFiles: { 'src/linked.ts': 'export const linkedMarker = 214\n' },
      scenario: { processes: [{ defaultTurn: reply('{{userText}}') }] }
    })
    const s = seed(t.page)
    const artifact = (await s.createArtifact({
      taskId: t.taskId,
      title: 'link-target.md',
      content: '# Linked artifact body'
    })) as { id: string }
    const self = (await t.page.evaluate(
      (id) => window.getTrpcVanillaClient().task.get.query({ id }),
      t.taskId
    )) as { project_id: string }
    const other = (await s.createTask({
      projectId: self.project_id,
      title: 'Link target task',
      status: 'todo'
    })) as { id: string }

    const answer = [
      `[Linked file](${t.cwd}/src/linked.ts:1)`,
      `[Linked artifact](artifact:${artifact.id.slice(0, 8)})`,
      `[Linked task](slayzone://task/${other.id})`
    ].join(' · ')
    await t.send(answer)
    const text = t.panel.locator('[data-chat-text]').last()
    await expect(text.getByRole('link', { name: 'Linked task' })).toBeVisible()

    // File → editor, at the cited file.
    await text.getByRole('link', { name: 'Linked file' }).click()
    await expect(
      t.page.locator('.cm-editor:visible .cm-content', { hasText: 'linkedMarker' })
    ).toBeVisible()
    expect(t.page.url()).toBe(appUrl)

    // Artifact (short id prefix) → artifacts panel, that artifact shown.
    await text.getByRole('link', { name: 'Linked artifact' }).click()
    await expect(
      t.page.locator('[data-panel-id="artifacts"]:visible').getByText('Linked artifact body')
    ).toBeVisible()
    expect(t.page.url()).toBe(appUrl)

    // Task → that task's tab.
    await text.getByRole('link', { name: 'Linked task' }).click()
    await expect.poll(() => activeTaskId(t.page)).toBe(other.id)
    expect(t.page.url()).toBe(appUrl)
  })

  test('web links are chips in prompt and answer; a click opens the URL, not the window', async ({
    chat,
    electronApp,
    mainWindow
  }) => {
    const appUrl = mainWindow.url()
    // Capture shell.openExternal so a click is observable without a real browser.
    await electronApp.evaluate(({ shell }) => {
      const g = globalThis as Record<string, unknown>
      g.__chatLinkCalls = [] as string[]
      g.__chatLinkOriginal = shell.openExternal.bind(shell)
      Object.defineProperty(shell, 'openExternal', {
        configurable: true,
        writable: true,
        value: async (url: string) => {
          ;(g.__chatLinkCalls as string[]).push(url)
        }
      })
    })
    try {
      const t = await chat.openTask({
        title: 'Chat link chips',
        scenario: { processes: [{ defaultTurn: reply('{{userText}}') }] }
      })
      const issue = 'https://github.com/vercel/next.js/issues/58421'
      await t.send(
        `See ${issue} · staging \`https://staging.example.com/app\` · run \`curl https://example.com/health -v\``
      )
      const prompt = t.panel.getByTestId('chat-user-message-card').last()
      await expect(prompt.locator(`a[data-chat-link="github"][href="${issue}"]`)).toBeVisible()

      const text = t.panel.locator('[data-chat-text]').last()
      const chip = text.locator('a[data-chat-link="github"]')
      await expect(chip).toHaveText('vercel/next.js#58421')
      // A code span holding only a URL is a chip; a URL inside longer code stays code.
      await expect(text.locator('a[data-chat-link="web"]')).toHaveText('staging.example.com/app')
      const inCode = text.locator('code a[href="https://example.com/health"]')
      await expect(inCode).toBeVisible()
      await expect(inCode).not.toHaveAttribute('data-chat-link')
      // …in the theme's link colour, underlined.
      const codeLink = await inCode.evaluate((a) => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--link)'
        a.append(probe)
        const link = getComputedStyle(probe).color
        probe.remove()
        const style = getComputedStyle(a)
        return { color: style.color, link, decoration: style.textDecorationLine }
      })
      expect(codeLink.color).toBe(codeLink.link)
      expect(codeLink.decoration).toContain('underline')

      // The chip carries the kind colour, distinct from the body text.
      const colors = await chip.evaluate((a) => ({
        border: getComputedStyle(a).borderColor,
        text: getComputedStyle(a.closest('[data-chat-text]') as Element).color
      }))
      expect(colors.border).not.toBe(colors.text)

      // Hover: the tooltip is the full URL alone.
      await chip.hover()
      await expect(t.page.locator('[data-slot="tooltip-content"]')).toHaveText(issue)

      await chip.click()
      await expect
        .poll(() =>
          electronApp.evaluate(() => (globalThis as Record<string, unknown>).__chatLinkCalls)
        )
        .toEqual([issue])
      expect(t.page.url()).toBe(appUrl)
    } finally {
      await electronApp.evaluate(({ shell }) => {
        const g = globalThis as Record<string, unknown>
        if (g.__chatLinkOriginal)
          Object.defineProperty(shell, 'openExternal', {
            configurable: true,
            writable: true,
            value: g.__chatLinkOriginal
          })
        delete g.__chatLinkCalls
        delete g.__chatLinkOriginal
      })
    }
  })
})

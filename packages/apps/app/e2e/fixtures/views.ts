import type { Locator, Page } from '@playwright/test'
import { expect } from './electron'
import { enterSubmenu } from './task-layout'

/**
 * Open a view's ⋮ → Add panel › and return its submenu, the pointer inside it (like a
 * task's ⋮ → Add panel ›).
 */
export async function openViewAddPanel(page: Page, viewPage: Locator): Promise<Locator> {
  await viewPage.getByTestId('view-menu').click()
  const trigger = page.getByTestId('view-add-panel')
  await trigger.click()
  const content = page.getByTestId('view-add-panel-content')
  await enterSubmenu(page, trigger, content)
  return content
}

/**
 * Add a panel of `kind` to a view through its ⋮ → Add panel menu, and wait until the
 * menu has closed: a menu still fading out takes the next click outside it (another
 * menu's trigger, a filter) as a dismiss, so that click would only close it.
 */
export async function addViewPanel(page: Page, viewPage: Locator, kind: string): Promise<void> {
  const menu = await openViewAddPanel(page, viewPage)
  await menu.getByTestId(`view-add-${kind}`).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** Open a view's Configure view dialog through its ⋮ menu. */
export async function configureViewFromMenu(viewPage: Locator): Promise<void> {
  await viewPage.getByTestId('view-menu').click()
  await viewPage.page().getByTestId('view-configure').click()
}

/**
 * Turn views on (Settings › Views › Use views): they are off by default, and off no
 * view opens nor shows in the sidebar.
 */
export async function enableViews(page: Page): Promise<void> {
  await page.evaluate(() =>
    (
      window as unknown as {
        __slayzone_tabStore: { getState: () => { setViewsEnabled: (on: boolean) => void } }
      }
    ).__slayzone_tabStore
      .getState()
      .setViewsEnabled(true)
  )
}

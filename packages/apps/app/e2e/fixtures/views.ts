import type { Locator, Page } from '@playwright/test'
import { expect } from './electron'

/**
 * Add a panel of `kind` to a view through its Add panel menu, and wait until the menu
 * has closed: a menu still fading out takes the next click outside it (another menu's
 * trigger, a filter) as a dismiss, so that click would only close it.
 */
export async function addViewPanel(page: Page, viewPage: Locator, kind: string): Promise<void> {
  await viewPage.getByTestId('view-add-panel').click()
  await page.getByTestId(`view-add-${kind}`).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

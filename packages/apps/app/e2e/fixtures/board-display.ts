import type { Page } from '@playwright/test'
import { expect } from './electron'

/**
 * Triage (id `inbox`) is a triage column, which a board leaves out by default (the
 * Triage view works it). Turn it on through the board's Display menu.
 */
export async function showTriageOnBoard(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Display' }).filter({ visible: true }).first().click()
  const toggle = page.locator('#display-triage')
  await expect(toggle).toBeVisible({ timeout: 5_000 })
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(toggle).toBeHidden()
}

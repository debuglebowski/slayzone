import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

/**
 * Open a disclosure the way a user does: click it until it reads expanded. The
 * timeline is virtualized and loads history pages while it scrolls (a jump to the
 * top, a page landing above), so a click can land while the row is still moving
 * and miss it; the row's expanded state itself outlives remounts (RowUiStateStore).
 */
async function openDisclosure(toggle: Locator): Promise<void> {
  await expect(toggle).toBeVisible()
  await expect(async () => {
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
}

/** Reveal grouped activity through the same disclosures a user opens. */
export async function expandActivities(
  panel: Locator,
  edge: 'first' | 'last' = 'last'
): Promise<void> {
  const summaries = panel.getByRole('button', { name: /^Activities / })
  const summary = edge === 'first' ? summaries.first() : summaries.last()
  await openDisclosure(summary)
}

export async function openActivityTool(
  panel: Locator,
  testId: string,
  index = 0
): Promise<Locator> {
  await expandActivities(panel)
  const card = panel.getByTestId(testId).nth(index)
  const toggle = card.getByRole('button').first()
  await openDisclosure(toggle)
  return card
}

/** Some cards put their test id inside the disclosed body. Open their named header. */
export async function openActivityCard(panel: Locator, name: RegExp): Promise<Locator> {
  await expandActivities(panel)
  const toggle = panel.getByRole('button', { name }).first()
  await openDisclosure(toggle)
  return toggle.locator('..')
}

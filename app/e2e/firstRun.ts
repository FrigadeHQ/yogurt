import { expect, type Page } from '@playwright/test'

/** The first run has a dictation page only where dictation works: not on Linux (as YOGURT_FAKE_PLATFORM pretends, when a test sets it) */
export const asksDictation = (platform: string = process.platform) => platform !== 'linux'

/** One row of the first run's permissions page */
export const permissionRow = (page: Page, kind: string) =>
  page.getByTestId('onboarding-permissions').locator(`[data-testid="permission-row"][data-kind="${kind}"]`)

/**
 * From the page after the permissions to home: dictation put off where it is asked, then the last page's button,
 * which waits until transcription is ready.
 */
export async function finishFirstRun(page: Page, platform?: string) {
  if (asksDictation(platform)) await page.getByTestId('dictation-later').click()
  await page.getByTestId('setup-open').click()
  await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
}

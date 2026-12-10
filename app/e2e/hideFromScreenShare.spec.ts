import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// #292: Settings → General can keep every Yogurt window out of screen shares, on a Mac and Windows only.
const main = join(import.meta.dirname, '../out/main/index.js')
const launch = (platform: string) =>
  electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PLATFORM: platform, YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-screen-share-')) } })
/** whether each open window is kept out of captures; Electron answers only on a Mac and Windows */
const protectedWindows = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isContentProtected()))

test('the switch is off by default, and turning it on hides the open windows from screen shares at once', async () => {
  test.skip(process.platform !== 'darwin' && process.platform !== 'win32', 'Electron leaves windows out of captures only on a Mac and Windows')
  const app = await launch(process.platform)
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click({ timeout: 15_000 })
    if (process.platform !== 'darwin') await page.locator('[data-testid="onboarding-step"][data-step="calendar"]').getByTestId('step-later').click({ timeout: 15_000 })
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    await openFromCorner(page, 'settings-open')
    const toggle = page.getByTestId('hide-from-screen-share')
    await expect(toggle).toHaveAccessibleName('Hide Yogurt when sharing your screen')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(await protectedWindows(app)).not.toContain(true)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => protectedWindows(app)).not.toContain(false)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect.poll(() => protectedWindows(app)).not.toContain(true)
  } finally {
    await app.close()
  }
})

test('@everywhere Linux has no such switch, so Settings leaves it out', async () => {
  const app = await launch('linux')
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click({ timeout: 15_000 })
    await page.locator('[data-testid="onboarding-step"][data-step="calendar"]').getByTestId('step-later').click({ timeout: 15_000 })
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    await openFromCorner(page, 'settings-open')
    await expect(page.getByTestId('login-toggle')).toBeVisible()
    await expect(page.getByTestId('hide-from-screen-share')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

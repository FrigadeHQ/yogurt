import { settingsSections } from '../src/shared/routes'
import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asksDictation } from './firstRun'

// Each computer's own words (forOs): a Mac keeps its text; Windows and Linux never read "Mac".
const main = join(import.meta.dirname, '../out/main/index.js')
const launch = (env: Record<string, string> = {}) =>
  electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-e2e-')), ...env } })

const WORDS = {
  win32: { theme: 'Match Windows', login: 'Open at login', tray: 'Show Yogurt in the notification area' },
  linux: { theme: 'Match my system', login: 'Open at login', tray: 'Show Yogurt in the tray' },
  darwin: { theme: 'Match my Mac', login: 'Open at login', tray: 'Show Yogurt in' },
}

for (const platform of ['win32', 'linux', 'darwin'] as const) {
  test(`@everywhere on ${platform}: the first run and Settings say this computer's own words`, async () => {
    const app = await launch({ YOGURT_FAKE_PLATFORM: platform, YOGURT_FAKE_PERMISSIONS: platform === 'darwin' ? 'granted' : 'unknown' })
    try {
      const page = await app.firstWindow()
      const mac = platform === 'darwin'
      await expect(page.getByText('Yogurt records calls without joining and writes notes on your computer.')).toBeVisible({ timeout: 15_000 })
      await page.getByTestId('intro-next').click()
      // Windows and Linux ask for a calendar link in the first run (the Mac asks for its own calendar, granted here)
      if (!mac) await page.getByTestId('step-later').click({ timeout: 15_000 })
      if (asksDictation(platform)) await page.getByTestId('dictation-later').click()
      // the last page says one thing about what happens next, the same on every computer
      const w = WORDS[platform]
      await expect(page.getByTestId('setup-next')).toHaveText('Join your next call and Yogurt will offer to take notes.')
      await page.getByTestId('setup-open').click()
      await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
      await openFromCorner(page, 'settings-open')
      const settings = page.getByTestId('settings')
      await expect(page.getByTestId('settings-theme').getByRole('radio')).toHaveCount(3)
      await expect(page.getByTestId('settings-theme').getByRole('radio', { name: w.theme, exact: true })).toBeChecked()
      await expect(page.getByTestId(mac ? 'settings-visibility' : 'menu-bar-toggle')).toHaveAccessibleName(w.tray)
      await expect(page.getByTestId(mac ? 'menu-bar-toggle' : 'settings-visibility')).toHaveCount(0)
      await expect(page.getByTestId('login-toggle')).toHaveAccessibleName(w.login)
      await page.getByTestId('settings-nav-storage').click()
      await expect(settings.getByText('Yogurt stores your meetings, notes and audio on this computer.')).toBeVisible()
      if (!mac) {
        for (const section of settingsSections) {
          await page.getByTestId('settings-nav-' + section).click()
          const panel = page.getByTestId('settings-page-' + section)
          await expect(panel).toBeVisible()
          await expect(panel).not.toContainText(/\bMac\b|menu bar|Finder|System Settings/)
        }
      }
    } finally { await app.close() }
  })
}

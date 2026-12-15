import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settingsSections } from '../src/shared/routes'
import { openFromCorner, pressSettingsShortcut } from './cornerNavigation'

test('Settings keeps the page, traps focus, closes and returns focus', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-settings-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ welcomed: true }))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_USER_DATA: profile, YOGURT_FAKE: '1',
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await page.evaluate(() => window.yogurt.nav.go('/trash'))
    await expect(page.getByTestId('trash-page')).toBeVisible()
    const opener = page.getByTestId('search-open')
    await opener.focus()
    await pressSettingsShortcut(app, page)
    const modal = page.getByTestId('settings-dialog')
    await expect(modal).toBeVisible()
    await expect(page.getByTestId('settings-filter')).toBeFocused()
    expect(await page.evaluate(() => window.yogurt.nav.current())).toBe('/trash')
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab')
      // At either end the trap takes a moment to bring focus back round.
      await expect.poll(() => modal.evaluate(el => el.contains(document.activeElement))).toBe(true)
    }
    // One Escape closes Settings from anywhere in it, also from an info button showing its label.
    await page.getByTestId('settings-nav-dictionary').click()
    // The page's rows come once the settings are read. A Tab before that leaves the page for the sidebar, a long way round.
    await expect(page.getByTestId('dictionary-words')).toBeVisible()
    for (let i = 0; i < 20 && !await page.locator('.settings-info:focus').count(); i++) await page.keyboard.press('Tab')
    await expect(page.getByRole('tooltip')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
    await expect(opener).toBeFocused()

    const corner = page.getByTestId('corner-menu-button')
    await corner.press('Enter')
    const menu = page.getByTestId('corner-menu')
    await expect(menu.getByTestId('corner-trash')).toHaveAttribute('aria-current', 'page')
    const settings = menu.getByTestId('settings-open')
    await expect(settings).toHaveAccessibleName('Settings')
    await settings.press('Enter')
    await expect(menu).toHaveCount(0)
    await expect(page.getByTestId('settings-filter')).toBeFocused()
    await expect(page.getByTestId('settings-filter')).toHaveAttribute('placeholder', 'Search settings')
    const nav = modal.getByRole('navigation', { name: 'Settings', exact: true })
    for (const [label, detail] of [['Keyboard shortcuts', 'keyboard-shortcuts'], ['Updates', 'updates']]) {
      const shortcut = nav.getByRole('button', { name: label, exact: true })
      await shortcut.click()
      await expect(page.getByTestId('settings-page-general-' + detail)).toBeVisible()
      await expect(shortcut).toHaveAttribute('aria-current', 'page')
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
    }
    await page.getByTestId('settings-close').click()
    await expect(modal).toHaveCount(0)
    await expect(corner).toBeFocused()

    await openFromCorner(page, 'settings-open')
    await page.getByTestId('settings-close').click()
    await expect(modal).toHaveCount(0)
    await expect(corner).toBeFocused()
    await pressSettingsShortcut(app, page)
    await expect(modal).toBeVisible()
    await page.locator('.app-modal-backdrop').click({ position: { x: 5, y: 5 } })
    await expect(modal).toHaveCount(0)
    await expect(page.getByTestId('trash-page')).toBeVisible()

    for (const [address, section] of [['calendar', 'connections-calendars'], ['recordings', 'storage'], ['notes-model', 'recording-summary-options'], ['import', 'import']]) {
      await page.evaluate(address => window.yogurt.nav.go('/settings/' + address), address)
      await expect(page.getByTestId('settings-page-' + section)).toBeVisible()
      await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toBe('/trash')
    }
    const filter = page.getByTestId('settings-filter')
    await expect(page.getByTestId('settings-nav-shared-links')).toHaveCount(0)
    await filter.fill('Shared links')
    await expect(page.getByText('No settings match', { exact: true })).toBeVisible()
    await filter.fill('battery')
    await page.locator('.settings-nav-result').getByText('Transcribe', { exact: true }).click()
    await expect(page.getByTestId('settings-transcription-timing')).toBeFocused()
    await filter.fill('zzzzzz')
    await expect(page.getByText('No settings match', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    for (const section of settingsSections) {
      await page.getByTestId('settings-nav-' + section).click()
      await expect(page.getByTestId('settings-page-' + section)).toBeVisible()
    }
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('search-input').fill('Import')
    await page.getByTestId('command-settings-import').click()
    await expect(page.getByTestId('search')).toHaveCount(0)
    await expect(page.getByTestId('settings-page-import')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('search-input').fill('Settings')
    await page.getByTestId('command-settings').click()
    await expect(page.getByTestId('search')).toHaveCount(0)
    await expect(modal).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
    await expect(page.getByTestId('trash-page')).toBeVisible()
  } finally { await app.close() }
})

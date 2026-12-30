import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// @everywhere: the iPhone companion on every computer. The real server starts (in fake mode on this computer only,
// not advertised), so the Windows and Linux CI show it listens there; YOGURT_FAKE_PLATFORM lets a Mac try their screens.
const main = join(import.meta.dirname, '../out/main/index.js')

for (const platform of ['win32', 'linux', 'darwin'] as const) {
  test(`@everywhere on ${platform}: Settings pairs an iPhone, and Windows says how to let it through the firewall`, async () => {
    const profile = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
    const identity = join(profile, 'companion.json')
    const app = await electron.launch({ args: [main], env: {
      ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_COMPANION: '1', YOGURT_FAKE_PLATFORM: platform, YOGURT_USER_DATA: profile,
    } })
    try {
      const page = await app.firstWindow()
      await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
      await openFromCorner(page, 'settings-open', 'connections')
      const phone = page.getByTestId('phone-settings')
      await expect(phone.getByRole('heading', { name: 'iPhone' })).toBeVisible()
      // YOGURT_FAKE_PLATFORM changes the UI. Keychain access depends on the host.
      if (process.platform === 'darwin') expect(existsSync(identity)).toBe(false)
      await phone.getByTestId('phone-pair').click()
      await expect(phone.getByTestId('phone-code')).toHaveText(/^\d{3}\d{3}$/)
      expect(existsSync(identity)).toBe(true)
      await expect(phone.getByTestId('phone-firewall')).toHaveCount(platform === 'win32' ? 1 : 0)
      if (platform === 'win32') await expect(phone.getByTestId('phone-firewall')).toContainText('Windows Firewall')
      await phone.getByTestId('phone-cancel').click()
      await expect(phone.getByTestId('phone-pair')).toBeVisible()
    } finally { await app.close() }
  })
}

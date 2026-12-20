import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')

test('Follow my mute in Teams is off until it is turned on, and the choice is kept', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await openFromCorner(page, 'settings-open', 'recording')
    const toggle = page.getByRole('switch', { name: 'Follow my mute in Teams' })
    const saved = () => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).followCallMute
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect.poll(saved).toBe(true)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect.poll(saved).toBeUndefined()
  } finally { await app.close() }
})

test('turned on without Accessibility, it says what is missing until it is allowed', async () => {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PLATFORM: 'darwin', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-e2e-')) } })
  const allow = (access: string) => app.evaluate((_e, access) => (globalThis as unknown as { __fake__: { permission(a: string[]): unknown } }).__fake__.permission(['accessibility', access]), access)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await allow('denied')
    await openFromCorner(page, 'settings-open', 'recording')
    const hint = page.getByText('turn on Yogurt so it can follow your mute')
    await expect(hint).toBeHidden()
    await page.getByRole('switch', { name: 'Follow my mute in Teams' }).click()
    await expect(hint).toBeVisible()
    await allow('granted')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(hint).toBeHidden()
  } finally { await app.close() }
})

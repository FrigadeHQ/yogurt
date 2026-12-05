import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>

test.skip(process.platform === 'linux', 'dictation is Mac and Windows only')

test('dictation is off until turned on, keeps the shortcut picked, and lists what was dictated', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-dictation-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  try {
    await expect(page.getByTestId('home')).toBeVisible()
    await openFromCorner(page, 'settings-open', 'dictation')
    const toggle = page.getByTestId('dictation-toggle')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('dictation-shortcut')).toHaveCount(0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    const mac = process.platform === 'darwin'
    await expect(page.getByTestId('dictation-shortcut')).toHaveText(mac ? '⌘⇧ Space' : 'Ctrl+Shift+Space')

    // a new shortcut: the next keys pressed
    await page.getByTestId('dictation-shortcut').click()
    await expect(page.getByTestId('dictation-shortcut-hint')).toHaveText('Press the keys you want to use.')
    await page.keyboard.press(mac ? 'Meta+Alt+KeyK' : 'Control+Alt+KeyK')
    await expect(page.getByTestId('dictation-shortcut')).toHaveText(mac ? '⌘⌥K' : 'Ctrl+Alt+K')
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).dictation).toEqual({ on: true, shortcut: 'CommandOrControl+Alt+K' })

    // a dictation lands in Recent dictations
    await expect(page.getByTestId('dictation-history')).toContainText('What you dictate shows up here')
    await fake(app, 'dictate', 2)
    await expect(page.getByTestId('dictation-item')).toHaveCount(1)
    await expect(page.getByTestId('dictation-item')).toContainText('please send the quarterly report')
    await expect.poll(() => fake<boolean>(app, 'dictationWindow')).toBe(false)
    await page.getByTestId('dictation-item').hover()
    await page.screenshot({ path: join(import.meta.dirname, '../test-results/dictation-settings.png') })
    await page.getByTestId('dictation-clear').click()
    await expect(page.getByTestId('dictation-item')).toHaveCount(0)

    // off: the shortcut is let go and the section folds back
    await toggle.click()
    await expect(page.getByTestId('dictation-shortcut')).toHaveCount(0)
  } finally { await app.close() }
})

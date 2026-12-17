import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MARK_FIT } from '../src/shared/logo'
import { finishFirstRun, permissionRow } from './firstRun'

const before = process.env.YOGURT_UI_REVIEW === 'before'
const main = join(import.meta.dirname, '../out/main/index.js')

test('first-run help stays in a bounded disclosure', async ({}, info) => {
  test.skip(before, 'The one-page permissions are only in the current build.')
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_CALENDAR: 'notDetermined', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-first-run-polish-')) } })
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByTestId('intro-next').click()
    await permissionRow(page, 'accessibility').getByTestId('permission-allow').click()
    const help = page.locator('.ob-guide-help')
    await help.locator('summary').click()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      expect(await help.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('1px')
      await page.screenshot({ path: info.outputPath(`permission-help-after-${colorScheme}.png`) })
    }
    await page.getByTestId('step-later').click()
    await finishFirstRun(page)
    await page.getByTestId('finish-setup-open').click()
    await expect(page.locator('[data-kind="accessibility"] .finish-setup-detail')).toHaveText('Adds speaker names to your transcript.')
    await expect(page.getByTestId('finish-setup')).toHaveAccessibleName('Finish setup')
    await expect(page.getByTestId('finish-setup').getByRole('heading', { name: 'Finish setup' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('finish-setup-after.png') })
  } finally { await app.close() }
})

test('hiding the checklist ignores repeat clicks and permission reads from before Hide or Undo', async () => {
  test.skip(before, 'Checklist Undo is only in the current build.')
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-checklist-race-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ welcomed: true }))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_CALENDAR: 'notDetermined', YOGURT_USER_DATA: dir } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const missing = await page.evaluate(() => window.yogurt.onboarding.nudge())
    const status = await page.evaluate(() => window.yogurt.permissions.status())
    await page.getByTestId('finish-setup-open').click()
    await expect(page.getByTestId('finish-setup')).toBeVisible()
    // Hold only these IPC responses, without slowing or replacing the app's renderer.
    await app.evaluate(({ ipcMain }, { missing, status }) => {
      let hidden = false, holdNudge = false, holdReads = true, hides = 0
      let finishHide: (() => void) | undefined
      const reads: (() => void)[] = [], nudges: (() => void)[] = []
      for (const channel of ['permissions:status', 'onboarding:dismiss-nudge', 'onboarding:restore-nudge', 'onboarding:nudge']) ipcMain.removeHandler(channel)
      ipcMain.handle('permissions:status', () => holdReads ? new Promise(resolve => reads.push(() => resolve(status))) : status)
      ipcMain.handle('onboarding:dismiss-nudge', () => { hides++; return new Promise<void>(resolve => { finishHide = () => { hidden = true; resolve() } }) })
      ipcMain.handle('onboarding:restore-nudge', () => { hidden = false })
      ipcMain.handle('onboarding:nudge', () => {
        const value = hidden ? [] : missing
        return holdNudge ? new Promise(resolve => nudges.push(() => resolve(value))) : value
      })
      ;(globalThis as any).__checklistRace = {
        stats: () => ({ hides, reads: reads.length, nudges: nudges.length }),
        finishHide: () => finishHide?.(), releaseReads: () => { holdReads = false; reads.splice(0).forEach(resolve => resolve()) },
        holdNudge: (on: boolean) => { holdNudge = on }, releaseNudges: () => nudges.splice(0).forEach(resolve => resolve()),
      }
    }, { missing, status })
    const gate = (action: string, value?: boolean) => app.evaluate((_e, [action, value]) => (globalThis as any).__checklistRace[action as string](value), [action, value])
    const paint = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(async () => (await gate('stats')).reads).toBeGreaterThan(0)
    await page.getByTestId('finish-setup-more').click()
    await page.getByTestId('finish-setup-hide').evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click() })
    await paint()
    await expect.poll(async () => (await gate('stats')).hides).toBe(1)
    await gate('finishHide')
    await expect(page.getByTestId('setup-hidden')).toHaveCount(1)
    await expect(page.getByTestId('finish-setup-open')).toHaveCount(0)
    await gate('releaseReads'); await paint()
    await expect(page.getByTestId('finish-setup-open')).toHaveCount(0)
    await gate('holdNudge', true)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(async () => (await gate('stats')).nudges).toBeGreaterThan(0)
    await gate('holdNudge', false)
    await page.getByTestId('setup-undo').click()
    await expect(page.getByTestId('finish-setup-open')).toBeVisible()
    await gate('releaseNudges'); await paint()
    await expect(page.getByTestId('finish-setup-open')).toBeVisible()
  } finally { await app.close() }
})

test('permission help starts collapsed and uses the same secondary action in onboarding and Settings', async ({}, info) => {
  test.skip(before, 'The revised help is only in the current build.')
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_FAKE_CALENDAR: 'granted', YOGURT_FAKE_NOTIFICATIONS: 'granted', YOGURT_FAKE_AX: 'denied', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-help-review-')) } })
  try {
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByTestId('intro-next').click()
    await permissionRow(page, 'accessibility').getByTestId('permission-allow').click()
    for (const surface of ['onboarding', 'settings'] as const) {
      const help = page.locator('.ob-guide-help')
      await expect(help).toBeVisible()
      await expect(help).not.toHaveAttribute('open', '')
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        const switchColor = surface === 'onboarding'
          ? await page.locator('.ob-steps [data-done=true]').first().evaluate(el => getComputedStyle(el).backgroundColor)
          : 'rgb(111, 0, 255)'
        await expect(page.locator('.ob-switch-on')).toHaveCSS('background-color', switchColor)
        await expect(page.getByTestId('settings-guide-relaunch')).not.toBeVisible()
        if (surface === 'settings') expect(await help.evaluate(el => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2))
        })).toBe(true)
        await page.screenshot({ path: info.outputPath(`help-${surface}-${colorScheme}-collapsed.png`) })
        await help.locator('summary').click()
        const restart = page.getByTestId('settings-guide-relaunch')
        await expect(restart).toBeVisible()
        await expect(restart).toHaveCSS('height', '30px')
        await expect(restart).toHaveClass(/workspace-button/)
        await expect(restart.locator('svg')).toHaveCount(0)
        await page.screenshot({ path: info.outputPath(`help-${surface}-${colorScheme}-expanded.png`) })
        await help.locator('summary').click()
      }
      if (surface === 'onboarding') {
        // only Accessibility is open, and it is optional: Continue goes on while its row still waits
        await page.getByTestId('step-continue').click()
        await finishFirstRun(page)
        await expect(page.getByTestId('finish-setup-open')).toHaveAccessibleName('Finish setup')
        const rocket = page.getByTestId('finish-setup-open').locator('svg[data-icon="Rocket"]')
        await expect(rocket).toBeVisible()
        await expect(rocket).toHaveAttribute('aria-hidden', 'true')
        await expect(page.getByTestId('finish-setup-open').locator('.search-group-count')).toBeVisible()
        await expect(page.getByTestId('finish-setup-open').locator('.search-group-count')).toHaveText('1')
        await page.getByTestId('finish-setup-open').click()
        await page.locator('[data-testid="finish-setup-item"][data-kind="accessibility"]').getByTestId('finish-setup-fix').click()
      } else {
        await help.locator('summary').click()
        await page.getByTestId('permission-guide-close').click()
        await expect(page.getByTestId('permission-guide')).toHaveCount(0)
        await page.locator('[data-testid="finish-setup-item"][data-kind="accessibility"]').getByTestId('finish-setup-fix').click()
        await expect(help).toBeVisible()
        await expect(help).not.toHaveAttribute('open', '')
        await expect(page.getByTestId('settings-guide-relaunch')).not.toBeVisible()
      }
    }
    await app.evaluate(() => (globalThis as any).__fake__.permission(['accessibility', 'granted']))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByTestId('permission-guide')).toHaveCount(0)
    await expect(page.getByTestId('finish-setup-open')).toHaveCount(0)
    await expect(page.getByTestId('finish-setup')).toHaveCount(0)
  } finally { await app.close() }
})

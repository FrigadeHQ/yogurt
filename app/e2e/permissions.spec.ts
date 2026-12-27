import { closeSettings, openDetail, openFromCorner, pressSettingsShortcut } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finishFirstRun, permissionRow } from './firstRun'

const main = join(import.meta.dirname, '../out/main/index.js')
const launch = (userData: string, env: Record<string, string> = {}) =>
  electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...env } })
const fake = (app: ElectronApplication, fn: string, arg?: unknown) =>
  app.evaluate((_e, [fn, arg]) => (globalThis as any).__fake__[fn as string](arg), [fn, arg] as const)
const settingsOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))
const firstRun = { YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_CALENDAR: 'notDetermined' }

test('first run asks for every permission on one page, then home; the next launch asks nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, firstRun)
  try {
    const page = await app.firstWindow()
    // Speech setup can finish before permission questions. It must not imply those steps are done.
    await expect(page.getByTestId('onboarding')).toHaveAttribute('data-phase', 'ready')
    await expect(page.getByTestId('onboarding-setup-status')).toHaveText('Transcription ready')
    await page.getByTestId('intro-next').click()
    await expect(page.getByRole('img', { name: 'Step 2 of 4', exact: true })).toBeVisible()
    const rows = page.getByTestId('onboarding-permissions').getByTestId('permission-row')
    await expect(rows).toHaveCount(5)
    // Continue waits for the microphone and the call audio; "Set up later" is the way past them
    await expect(page.getByTestId('step-continue')).toBeDisabled()
    await expect(page.getByTestId('step-later')).toHaveText('Set up later')
    for (const kind of ['mic', 'systemAudio', 'calendar', 'notifications']) {
      const row = permissionRow(page, kind)
      await expect(row.getByTestId('permission-detail')).not.toBeEmpty()
      await row.getByTestId('permission-allow').click()
      await expect(row).toHaveAttribute('data-state', 'done')
    }
    await expect(page.getByTestId('step-continue')).toBeEnabled()
    await permissionRow(page, 'accessibility').getByTestId('permission-allow').click()
    await fake(app, 'accessibility', true)
    // noticed by itself, then Continue
    await expect(permissionRow(page, 'accessibility')).toHaveAttribute('data-state', 'done', { timeout: 5000 })
    await page.getByTestId('step-continue').click()
    // Back shows the rows as they were left, and Enter is the page's main button again
    await page.getByTestId('step-back').click()
    await expect(page.getByTestId('onboarding-permissions').locator('[data-testid="permission-row"][data-state="done"]')).toHaveCount(5)
    await expect(page.getByTestId('step-title')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('onboarding-dictation')).toBeVisible()
    await finishFirstRun(page)
    const st = await fake(app, 'permissions') as Record<string, string>
    expect(st).toEqual({ mic: 'granted', systemAudio: 'granted', calendar: 'granted', notifications: 'granted', accessibility: 'granted' })
    expect(settingsOf(dir)).toMatchObject({ welcomed: true })
  } finally { await app.close() }
  const again = await launch(dir, firstRun)
  try {
    const page = await again.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('onboarding')).toHaveCount(0)
  } finally { await again.close() }
})

for (const login of [true, false]) test(`everything put off still reaches home, with Open at login ${login ? 'on, as the last page has it' : 'off once its switch is turned off'}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, firstRun)
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    await page.getByTestId('step-later').click()
    await page.getByTestId('dictation-later').click()
    const toggle = page.getByTestId('setup-login')
    await expect(toggle).toHaveAccessibleName('Open at login')
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    if (!login) {
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
    }
    // nothing is decided until the last button
    expect(settingsOf(dir).openAtLogin).toBeUndefined()
    expect(settingsOf(dir).welcomed).toBeUndefined()
    await page.getByTestId('setup-open').click()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    expect(settingsOf(dir)).toMatchObject({ welcomed: true, openAtLogin: login })
    expect(await fake(app, 'permissions')).toMatchObject({ mic: 'unknown', calendar: 'unknown' })
  } finally { await app.close() }
})

test('turned off before: the row opens System Settings instead', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_PERMISSIONS: 'denied', YOGURT_FAKE_CALENDAR: 'granted' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    const mic = permissionRow(page, 'mic')
    await expect(mic).toHaveAttribute('data-state', 'denied')
    await mic.getByTestId('permission-allow').click()
    // Opening Settings is not permission: the row waits, and the page can still be put off
    await expect(mic).toHaveAttribute('data-state', 'away')
    // calendar was already on: never asked
    await expect(permissionRow(page, 'calendar')).toHaveCount(0)
    await page.getByTestId('step-later').click()
    await expect(page.getByTestId('onboarding-dictation')).toBeVisible()
    const m = await fake(app, 'main') as { systemSettings: string[] }
    expect(m.systemSettings).toEqual([expect.stringContaining('Privacy_Microphone')])
  } finally { await app.close() }
})

test('settings: granted permissions offer Manage, with open at login and theme controls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await openFromCorner(page, 'settings-open', 'connections')
    await expect(page.getByTestId('settings')).toBeVisible()
    const rows = page.getByTestId('permission-row')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toHaveAttribute('data-status', 'granted')
    await expect(rows.nth(1).getByTestId('permission-open')).toHaveText('Manage')
    await rows.nth(1).getByTestId('permission-open').click()
    expect((await fake(app, 'main') as { systemSettings: string[] }).systemSettings).toEqual([expect.stringContaining('Privacy_ScreenCapture')])
    await page.getByTestId('settings-nav-recording').click()
    await expect(page.getByRole('switch', { name: 'Stop recording when the call ends', exact: true })).toBeChecked()
    await expect(page.getByTestId('settings')).toContainText('Automatically end the recording a few seconds after you hang up.')
    await page.getByTestId('settings-nav-general').click()
    await page.getByTestId('login-toggle').click()
    await expect(page.getByTestId('login-toggle')).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => settingsOf(dir).openAtLogin).toBe(true)
    const visibility = page.getByRole('combobox', { name: 'Show Yogurt in', exact: true })
    await expect(visibility).toHaveText('Menu bar and Dock')
    await visibility.click()
    await expect(page.getByRole('option')).toHaveText(['Menu bar and Dock', 'Menu bar only', 'Dock only', 'Neither'])
    await page.keyboard.press('Escape')
    await visibility.click()
    await page.getByRole('option', { name: 'Dock only', exact: true }).click()
    await expect(visibility).toHaveText('Dock only')
    await expect.poll(() => settingsOf(dir).showInMenuBar).toBe(false)
    expect(await fake(app, 'tray')).toContain('Open Yogurt')
    await visibility.click()
    await page.getByRole('option', { name: 'Menu bar only', exact: true }).click()
    await expect(visibility).toHaveText('Menu bar only')
    await expect.poll(() => settingsOf(dir).showInDock).toBe(false)
    await expect.poll(() => settingsOf(dir).showInMenuBar).toBeUndefined()
    await visibility.click()
    await page.getByRole('option', { name: 'Menu bar and Dock', exact: true }).click()
    await expect(visibility).toHaveText('Menu bar and Dock')
    await expect.poll(() => settingsOf(dir).showInDock).toBeUndefined()
    await page.getByTestId('settings-theme').getByText('Dark', { exact: true }).click()
    await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark')
    await expect.poll(() => settingsOf(dir).theme).toBe('dark')
    await page.getByTestId('settings-theme').getByText('Match my Mac', { exact: true }).click()
    await expect.poll(() => settingsOf(dir).theme).toBeUndefined()
    // by keyboard: the arrow keys go on working after the first change, because focus stays on the choices
    const choices = page.getByTestId('settings-theme')
    await choices.getByRole('radio', { checked: true }).focus()
    for (const _ of [1, 2, 3]) {
      const before = await choices.getByRole('radio', { checked: true }).getAttribute('value')
      await page.keyboard.press('ArrowRight')
      await expect(choices.getByRole('radio', { checked: true })).not.toHaveAttribute('value', before!)
      await expect(choices.getByRole('radio', { checked: true })).toBeFocused()
    }
    await closeSettings(page)
    await expect(page.getByTestId('home')).toBeVisible()
  } finally { await app.close() }
})

test('settings: your name, the Mac\'s full name until changed; cleared, it goes back to that', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_FULL_NAME: 'Dana Reyes' })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await openFromCorner(page, 'settings-open', 'general')
    const name = page.getByTestId('settings-name')
    await expect(name).toHaveValue('Dana Reyes')
    await name.fill('  Dana  R. ')
    await name.press('Enter')
    await expect.poll(() => settingsOf(dir).myName).toBe('Dana R.')
    await name.fill('')
    await name.blur()
    await expect.poll(() => settingsOf(dir).myName).toBeUndefined()
    await expect(name).toHaveValue('Dana Reyes')
  } finally { await app.close() }
})

test('music pauses while recording and plays again after, only if it was playing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_MUSIC: '1' })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await page.getByTestId('new-note').or(page.getByTestId('past-empty').getByRole('button')).first().click()
    await expect(page.getByTestId('note')).toBeVisible()
    await expect.poll(async () => (await fake(app, 'main') as { mediaCalls: string[][] }).mediaCalls).toEqual([['media-pause']])
    await fake(app, 'trayClick', 'stop')
    await expect.poll(async () => (await fake(app, 'main') as { mediaCalls: string[][] }).mediaCalls).toEqual([['media-pause'], ['media-resume', 'com.apple.Music']])
  } finally { await app.close() }
})

test('menu bar: shows recording, and Yogurt keeps running with its window closed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await fake(app, 'calendarEvents', [])
    await expect.poll(() => fake(app, 'tray')).toEqual(['Today', 'No events', '', 'New recording', 'Ask Yogurt', '', 'Open Yogurt', 'Settings…', '', 'Quit Yogurt'])
    await fake(app, 'trayClick', 'new')
    await expect(page.getByTestId('note')).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => fake(app, 'tray')).toEqual([expect.stringMatching(/^Recording · /), 'Pause recording', 'Stop recording', '', 'Today', 'No events', '', 'Ask Yogurt', '', 'Open Yogurt', 'Settings…', '', 'Quit Yogurt'])
    await fake(app, 'trayClick', 'pause')
    await expect.poll(() => fake(app, 'tray')).toContain('Resume recording')
    await fake(app, 'trayClick', 'pause')
    await expect.poll(() => fake(app, 'tray')).toContain('Pause recording')
    await fake(app, 'trayClick', 'stop')
    await expect.poll(() => fake(app, 'tray')).toEqual(['Today', 'No events', '', 'New recording', 'Ask Yogurt', '', 'Open Yogurt', 'Settings…', '', 'Quit Yogurt'])
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()))
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length)).toBe(0)
    // the main window again (not the widget or the card)
    await fake(app, 'trayClick', 'open')
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length)).toBe(1)
    await expect.poll(() => app.windows().filter((w) => !w.isClosed() && /index\.html$|:\d+\/?$/.test(w.url())).length, { timeout: 15_000 }).toBe(1)
    const back = app.windows().find((w) => !w.isClosed() && /index\.html$|:\d+\/?$/.test(w.url()))!
    await expect(back.getByTestId('app-shell')).toBeVisible({ timeout: 15_000 })
  } finally { await app.close() }
})

test('the dock icon and a second launch bring back a closed main window with the tray hidden, even while recording', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await page.evaluate(() => window.yogurt.settings.setAppVisibility('dock'))
    expect(settingsOf(dir).showInMenuBar).toBe(false)
    await fake(app, 'trayClick', 'new')
    await expect(page.getByTestId('note')).toBeVisible({ timeout: 15_000 })
    // the main window is the big one (the widget and the card are small)
    const mainCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.getBounds().width >= 700 && w.isVisible()).length)
    for (const event of ['activate', 'second-instance']) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.getBounds().width >= 700).forEach((w) => w.close()))
      await expect.poll(mainCount).toBe(0)
      // the recording widget is still up, so the app has windows
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBeGreaterThan(0)
      // a real second launch always passes its arguments, and the handler reads them on every platform
      await app.evaluate(({ app }, e) => { app.emit(e as 'activate', {}, []) }, event)
      await expect.poll(mainCount).toBe(1)
    }
    // Also cover no retained main window (e.g. first opened from a login-only launch).
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.getBounds().width >= 700).forEach((w) => w.destroy()))
    await expect.poll(mainCount).toBe(0)
    await app.evaluate(({ app }) => { app.emit('activate') })
    await expect.poll(mainCount).toBe(1)
    expect(settingsOf(dir).showInMenuBar).toBe(false)
    await fake(app, 'trayClick', 'stop')
    await expect.poll(() => fake(app, 'tray')).toContain('New recording')
  } finally { await app.close() }
})

test('the first run never asks about music, even with a player running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { ...firstRun, YOGURT_FAKE_PLAYER: '1' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    await expect(page.getByTestId('step-title')).toBeFocused()
    const kinds = ['mic', 'systemAudio', 'calendar', 'notifications', 'accessibility']
    // the keyboard alone walks the list: Tab reaches the first Allow, and a row that turns on hands the keyboard to the next
    await page.keyboard.press('Tab')
    for (const [i, kind] of kinds.slice(0, -1).entries()) {
      await expect(permissionRow(page, kind).getByTestId('permission-allow')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(permissionRow(page, kind)).toHaveAttribute('data-state', 'done')
      await expect(permissionRow(page, kinds[i + 1]).getByTestId('permission-allow')).toBeFocused()
    }
    await page.getByTestId('step-continue').click()
    await finishFirstRun(page)
    expect((await fake(app, 'main') as { mediaCalls: string[][] }).mediaCalls).toEqual([])
  } finally { await app.close() }
})

test('quitting while recording plays the music again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_MUSIC: '1' })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  await fake(app, 'trayClick', 'new')
  await expect.poll(async () => (await fake(app, 'main') as { mediaCalls: string[][] }).mediaCalls).toEqual([['media-pause']])
  await app.close()
  expect(readFileSync(join(dir, 'fake-media.log'), 'utf8').trim().split('\n')).toEqual(['media-pause', 'media-resume com.apple.Music'])
})

test('managed Macs and notifications already asked read plainly in Settings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_MIC: 'restricted', YOGURT_FAKE_CALENDAR: 'granted' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    // the managed mic is never a question: the page has no row for it
    await expect(permissionRow(page, 'systemAudio')).toBeVisible()
    await expect(permissionRow(page, 'mic')).toHaveCount(0)
    for (const kind of ['systemAudio', 'notifications']) {
      await permissionRow(page, kind).getByTestId('permission-allow').click()
      await expect(permissionRow(page, kind)).toHaveAttribute('data-state', 'done')
    }
    // the call audio is on and the mic is not this page's to ask: Continue is live with Accessibility still open
    await page.getByTestId('step-continue').click()
    await finishFirstRun(page)
    await openFromCorner(page, 'settings-open', 'connections')
    const mic = page.locator('[data-testid="permission-row"][data-kind="mic"]')
    await expect(mic).toHaveAttribute('data-status', 'restricted')
    await expect(mic).toContainText('Managed by your organization')
    await expect(mic.getByTestId('permission-open')).toHaveCount(0)
    await page.getByTestId('settings-nav-notifications').click()
    await expect(page.locator('[data-testid="permission-row"][data-kind="notifications"]')).toHaveAttribute('data-status', 'granted')
  } finally { await app.close() }
})

test('names from calls are optional and stay off if you leave System Settings without granting access', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_FAKE_AX: 'unknown' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    const ax = permissionRow(page, 'accessibility')
    await expect(page.getByTestId('permission-group').getByRole('heading')).toHaveText(['Optional'])
    await expect(ax).toHaveAttribute('data-state', 'open')
    await expect(ax.getByTestId('permission-detail')).toHaveText('Adds speaker names to your transcript.')
    await expect(page.getByTestId('step-continue')).toBeEnabled()
    await expect(page.getByTestId('step-later')).toHaveCount(0)
    await ax.getByTestId('permission-allow').click()
    await expect(ax.getByTestId('permission-waiting')).toHaveText('Finish in System Settings')
    await expect(page.getByTestId('settings-guide')).toBeVisible()
    await page.getByTestId('step-continue').click()
    await finishFirstRun(page)
    expect(settingsOf(dir).axAsked).toBe(true)
    await openFromCorner(page, 'settings-open', 'connections')
    const row = page.locator('[data-testid="permission-row"][data-kind="accessibility"]')
    await expect(row).toHaveAttribute('data-status', 'denied')
    await expect(row).toContainText('Names from your calls')
    await row.getByTestId('permission-open').click()
    // once from the first run's row, once from here
    await expect.poll(async () => (await fake(app, 'main') as { systemSettings: string[] }).systemSettings).toEqual([expect.stringContaining('Privacy_Accessibility'), expect.stringContaining('Privacy_Accessibility')])
    await expect(row).toHaveAttribute('data-status', 'denied')
  } finally { await app.close() }
})

test('notifications asked once are not asked again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir, { YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_FAKE_NOTIFICATIONS: 'unknown' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    const row = permissionRow(page, 'notifications')
    await row.getByTestId('permission-allow').click()
    await expect(row).toHaveAttribute('data-state', 'done')
    await page.getByTestId('step-continue').click()
    await finishFirstRun(page)
    expect((await page.evaluate(() => window.yogurt.permissions.status())).notifications).toBe('granted')
  } finally { await app.close() }
})

test('previously denied Accessibility is rechecked on return from Settings before continuing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ axAsked: true }))
  const app = await launch(dir, { YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_FAKE_AX: 'denied' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    const ax = permissionRow(page, 'accessibility')
    await expect(ax).toHaveAttribute('data-state', 'denied')
    await expect(ax.getByTestId('permission-detail')).toHaveText('Turned off before. Turn it on in System Settings.')
    await ax.getByTestId('permission-allow').click()
    await expect(page.getByTestId('settings-guide')).toBeVisible()
    await fake(app, 'accessibility', true)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(ax).toHaveAttribute('data-state', 'done')
    await expect(page.getByTestId('step-continue')).toHaveText('Continue')
    await page.getByTestId('step-continue').click()
    await finishFirstRun(page)
    await openFromCorner(page, 'settings-open', 'connections')
    const row = page.locator('[data-testid="permission-row"][data-kind="accessibility"]')
    await expect(row).toHaveAttribute('data-status', 'granted')
    await fake(app, 'accessibility', false)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(row).toHaveAttribute('data-status', 'denied')
  } finally { await app.close() }
})

test('appearance: three choices with previews change and save', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await pressSettingsShortcut(app, page)
    await expect(page.getByTestId('settings')).toBeVisible()
    const choices = page.getByRole('group', { name: 'Appearance', exact: true })
    const choice = (label: string) => choices.getByRole('radio', { name: label, exact: true })
    await expect(choices.getByRole('radio')).toHaveCount(3)
    await expect(choices.locator('.settings-choice-preview')).toHaveCount(3)
    for (const [mode, label] of [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match my Mac']]) {
      await choices.getByText(label, { exact: true }).click()
      await expect(choice(label)).toBeChecked()
      await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe(mode)
      await expect.poll(() => settingsOf(dir).theme).toBe(mode === 'system' ? undefined : mode)
    }
    await choice('Match my Mac').focus()
    await expect(choice('Match my Mac')).toBeFocused()
    await page.reload()
    await expect(page.getByTestId('home')).toBeVisible()
    await pressSettingsShortcut(app, page)
    await expect(choice('Match my Mac')).toBeChecked()
  } finally { await app.close() }
})

test('settings permission statuses and actions stay consistent without claiming unknown grants', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    for (const [kind, access] of [['mic', 'unknown'], ['systemAudio', 'denied'], ['calendar', 'granted'], ['notifications', 'asked'], ['accessibility', 'unknown']]) {
      await fake(app, 'permission', [kind, access])
    }
    await pressSettingsShortcut(app, page)
    await page.getByTestId('settings-nav-connections').click()
    // the calendar's row is on the Calendars page; microphone, call audio and names from calls are on the page that opens it
    const sectionFor = async (kind: string) => {
      await page.getByTestId('settings-nav-' + (kind === 'notifications' ? 'notifications' : 'connections')).click()
      if (kind === 'calendar') await openDetail(page, 'connections', 'calendars')
    }
    const row = (kind: string) => page.locator(`[data-testid="permission-row"][data-kind="${kind}"]`)
    // the row's own button, apart from the info button beside its name
    const action = (kind: string) => row(kind).locator('.settings-action')
    await expect(row('mic').getByTestId('permission-status')).toHaveCount(0)
    for (const [kind, status] of [['systemAudio', 'Off'], ['calendar', 'On'], ['notifications', 'Check in Settings'], ['accessibility', 'Not set up']]) {
      await sectionFor(kind)
      await expect(row(kind).getByTestId('permission-status')).toHaveText(status)
    }
    await fake(app, 'permission', ['mic', 'restricted'])
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(row('mic').getByTestId('permission-status')).toHaveText('Managed by your organization')
    await expect(action('mic')).toHaveCount(0)
    await fake(app, 'permission', ['mic', 'unknown'])
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    for (const kind of ['mic', 'systemAudio', 'notifications', 'accessibility']) {
      await sectionFor(kind)
      await expect(action(kind)).toHaveClass(/\bprimary\b/)
    }
    await sectionFor('calendar')
    await expect(action('calendar')).toHaveText('Manage')
    await expect(action('calendar')).not.toHaveClass(/\bprimary\b/)
    await sectionFor('systemAudio')
    await expect(action('systemAudio')).toHaveText('Turn on')
    await row('accessibility').getByTestId('permission-open').click()
    expect((await fake(app, 'main') as { systemSettings: string[] }).systemSettings.at(-1)).toContain('Privacy_Accessibility')
    await row('systemAudio').getByTestId('permission-open').click()
    await expect(row('systemAudio').getByTestId('permission-status')).toHaveText('Off')
    await row('mic').getByTestId('permission-ask').click()
    await expect(row('mic').getByTestId('permission-status')).toHaveText('On')
    await expect(action('mic')).toHaveText('Manage')
    await expect(action('mic')).not.toHaveClass(/\bprimary\b/)
    await fake(app, 'permission', ['systemAudio', 'granted'])
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(row('systemAudio').getByTestId('permission-status')).toHaveText('On')
    await page.getByTestId('settings-nav-notifications').click()
    await expect(row('notifications').getByTestId('permission-status')).toHaveText('Check in Settings')
    await expect(action('notifications')).toHaveText('Open System Settings')
    await fake(app, 'permission', ['notifications', 'unknown'])
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(row('notifications').getByTestId('permission-status')).toHaveCount(0)
    await expect(action('notifications')).toHaveText('Turn on')
    await row('notifications').getByTestId('permission-ask').click()
    expect((await page.evaluate(() => window.yogurt.permissions.status())).notifications).toBe('granted')
    await expect(row('notifications').getByTestId('permission-status')).toHaveText('On')
    await expect(action('notifications')).toHaveText('Manage')
  } finally { await app.close() }
})

test('menu bar: the meeting heading is informational, Join records its prepared note, Ask uses the note and Settings opens over it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launch(dir)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const now = Date.now()
    const event = { id: 'tray-event', title: 'Launch planning', start: new Date(now - 60000).toISOString(), end: new Date(now + 3600000).toISOString(), attendees: [{ name: 'Organizer', email: null }] }
    await fake(app, 'calendarEvents', [{ ...event, url: 'https://meet.google.com/abc-defg-hij' }])
    await expect.poll(() => fake(app, 'tray')).toEqual(expect.arrayContaining(['Today', expect.stringMatching(/ · Launch planning · .+ left$/)]))
    // Join and record now sit in the event's submenu, which the hook doesn't list: clicking Join below proves it is there.
    await fake(app, 'trayClick', 'next')
    await expect(page.getByTestId('home')).toBeVisible()
    await page.evaluate(day => window.yogurt.meetings.prepare('tray-event', day), now)
    await expect(page.getByTestId('note-title')).toHaveText('Launch planning')
    await expect(page.getByTestId('note-start')).toBeVisible()
    const route = await page.evaluate(() => window.yogurt.nav.current())
    await fake(app, 'trayClick', 'ask')
    await expect(page.getByTestId('chat-panel')).toBeVisible()
    await page.keyboard.press('Escape')
    await fake(app, 'trayClick', 'settings')
    await expect(page.getByTestId('settings')).toBeVisible()
    await closeSettings(page)
    await expect(page.getByTestId('note-title')).toHaveText('Launch planning')
    await fake(app, 'trayClick', 'join')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    expect(await page.evaluate(() => window.yogurt.nav.current())).toBe(route)
    await fake(app, 'trayClick', 'stop')
    await fake(app, 'calendarEvents', [{ ...event, id: 'review', title: 'Design review' }])
    // the menu has read the new meeting: a Record in the submenu from before the change would be for the meeting that's gone
    await expect.poll(() => fake(app, 'tray')).toEqual(expect.arrayContaining([expect.stringMatching(/ · Design review · .+ left$/)]))
    await fake(app, 'trayClick', 'record')
    await expect(page.getByTestId('note-title')).toHaveText('Design review')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await fake(app, 'trayClick', 'stop')
    await page.getByTestId('nav-home').click()
    await fake(app, 'trayClick', 'ask')
    await expect(page.getByTestId('chat-page')).toBeVisible()
  } finally { await app.close() }
})

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finishFirstRun, permissionRow } from './firstRun'

const main = join(import.meta.dirname, '../out/main/index.js')

test('first run: progress while the models arrive, then the home screen', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  // slow enough to see the bar (only the speech model is waited for)
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, YOGURT_FAKE_STEP_MS: '500' } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('onboarding')).toBeVisible()
    await expect(page.getByTestId('onboarding').getByTestId('wordmark')).toBeVisible()
    await expect(page.getByTestId('step-title')).toHaveText('Almost ready')
    const bar = page.getByTestId('setup-progress')
    await expect(bar).toBeVisible()
    // moves above zero before it is done
    await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 20_000 }).toBeGreaterThan(0)
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('onboarding')).toHaveCount(0)
    // the speech model is on disk; no voice models are fetched any more
    expect(readdirSync(join(userData, 'models', 'asr')).some((f) => f.endsWith('.bin'))).toBe(true)
    expect(existsSync(join(userData, 'models', 'diarizer'))).toBe(false)
  } finally { await app.close() }
})

test('with fake downloads setup finishes by itself, and the second launch goes straight to home', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const env = { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData }
  for (let i = 0; i < 2; i++) {
    const app = await electron.launch({ args: [main], env })
    try {
      const page = await app.firstWindow()
      await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    } finally { await app.close() }
  }
})

test('first run records as soon as speech and speakers are in; notes say they are getting ready, then write themselves once the notes model lands', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  // the notes model takes its time: everything else is quick; it lands well after the meeting and the question, however slow the machine
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, YOGURT_FAKE_NOTES_MODEL_MS: '40000' } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 10_000 })
    expect(readdirSync(join(userData, 'models')).includes('llm') && readdirSync(join(userData, 'models', 'llm')).some((f) => f.endsWith('.gguf'))).toBe(false)
    await page.getByTestId('new-note').or(page.getByTestId('past-empty').getByRole('button')).first().click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await expect.poll(async () => (await page.evaluate((id) => window.yogurt.transcript.get(id), id)).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
    await page.getByTestId('note-stop').click()
    await page.getByRole('tab', { name: 'Summary', exact: true }).click()
    await expect(page.getByTestId('note-enhanced-model-download')).toContainText("Waiting for Yogurt AI to download")
    // a question waits too, and says why (never as if notes were being written)
    await page.getByTestId('chat-open').click()
    await page.getByTestId('chat-input').fill('What was decided?')
    await page.getByTestId('chat-input').press('Enter')
    await expect(page.getByTestId('chat-turn').last()).toContainText("Your question is waiting for Yogurt's AI to download.")
    await expect(page.getByTestId('chat-turn').last()).not.toContainText('Generating notes')
    // the notes model lands: the notes are written without anyone asking, and the question is answered
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 60_000 })
    await expect(page.getByTestId('chat-turn').last()).toContainText('Tuesday', { timeout: 30_000 })
  } finally { await app.close() }
})

// ---- the launch screen, the intro, the permissions page, Finish setup and the recording's own message ----

const launchWith = (userData: string, env: Record<string, string> = {}) =>
  electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...env } })
const fake = (app: ElectronApplication, fn: string, arg?: unknown) =>
  app.evaluate((_e, [fn, arg]) => (globalThis as any).__fake__[fn as string](arg), [fn, arg] as const)
const settingsOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))
const firstRun = { YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_CALENDAR: 'notDetermined' }
const focus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

test('a slow start shows the launch screen until Yogurt is ready, then goes', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(userData, { YOGURT_FAKE_BOOT_MS: '2000' })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('boot-screen')).toBeVisible()
    await expect(page.getByTestId('boot-screen')).toHaveAttribute('aria-label', 'Yogurt')
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('boot-screen')).toHaveCount(0)
  } finally { await app.close() }
})

test('a quick start goes straight to home, with the launch screen gone', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(userData)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('boot-screen')).toHaveCount(0)
  } finally { await app.close() }
})

test('the welcome says what Yogurt is on one screen, and Get started goes on to the permissions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(dir, firstRun)
  try {
    const page = await app.firstWindow()
    const intro = page.getByTestId('intro-page')
    await expect(intro.getByRole('heading')).toHaveText('Take note.')
    // the page's words take the keyboard, and Enter is its main button
    await expect(intro.getByRole('heading')).toBeFocused()
    await expect(page.getByTestId('intro-next')).toHaveText('Get started')
    await expect(page.getByRole('img', { name: 'Step 1 of 4', exact: true })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('onboarding-permissions')).toBeVisible()
    await expect(page.getByTestId('step-title')).toBeFocused()
    await expect.poll(() => settingsOf(dir).introSeen).toBe(true)
    // no account and no terms: the permissions, dictation, and a last page
    await expect(page.getByRole('img', { name: 'Step 2 of 4', exact: true })).toBeVisible()
    // Back says so, and goes to the page before
    await expect(page.getByTestId('step-back')).toHaveText('Back')
    await page.getByTestId('step-back').click()
    await expect(intro.getByRole('heading')).toBeFocused()
    await expect(page.getByTestId('step-back')).toHaveCount(0)
  } finally { await app.close() }
  // reopened halfway (say, after a restart for a permission): straight back to the permissions
  const again = await launchWith(dir, firstRun)
  try {
    const page = await again.firstWindow()
    await expect(page.getByTestId('onboarding-permissions')).toBeVisible()
    await expect(page.getByTestId('intro-page')).toHaveCount(0)
    // the first page shown has nowhere to go back to
    await expect(page.getByTestId('step-back')).toHaveCount(0)
  } finally { await again.close() }
})

test('one page asks for every permission: each row says why and whether recording needs it, Allow asks the Mac in any order, and Accessibility goes through System Settings and back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(dir, firstRun)
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    await expect(page.getByTestId('step-title')).toHaveText('Permissions')
    // a row each, in order, named as System Settings names them, each with why; two groups say whether recording needs it
    const rows = page.getByTestId('onboarding-permissions').getByTestId('permission-row')
    await expect(rows.locator('[id^="permission-title-"]')).toHaveText(['Microphone', 'Screen & System Audio Recording', 'Calendars', 'Notifications', 'Accessibility'])
    const groups = page.getByTestId('onboarding-permissions').getByTestId('permission-group')
    await expect(groups.getByRole('heading')).toHaveText(['Required', 'Optional'])
    await expect(groups.nth(0).locator('[id^="permission-title-"]')).toHaveText(['Microphone', 'Screen & System Audio Recording'])
    await expect(groups.nth(1).locator('[id^="permission-title-"]')).toHaveText(['Calendars', 'Notifications', 'Accessibility'])
    await expect(rows.getByTestId('permission-detail')).toHaveText(['Writes down what you say.', 'Writes down what other participants say.', 'Puts the meeting name and guest list in your notes.', 'Alerts you before meetings and when calls start.', 'Adds speaker names to your transcript.'])
    const row = (kind: string) => permissionRow(page, kind)
    const allow = (kind: string) => row(kind).getByTestId('permission-allow')
    await expect(allow('mic')).toHaveAccessibleName('Allow Microphone')
    await expect(allow('mic')).toHaveAccessibleDescription('Required Writes down what you say.')
    await expect(allow('calendar')).toHaveAccessibleDescription('Optional Puts the meeting name and guest list in your notes.')
    // no row is the main one: Continue is the page's main button, and it waits for the two that recording needs
    await expect(rows.locator('[data-primary]')).toHaveCount(0)
    const go = page.getByTestId('step-continue')
    await expect(go).toBeDisabled()
    await expect(page.getByText('Turn on the microphone and call audio to continue.')).toHaveCount(0)
    const later = page.getByTestId('step-later')
    await expect(later).toHaveAccessibleName('Set up later')
    await expect(later).toBeEnabled()
    // Enter is Continue's key, so while Continue is shut it does nothing: no row is asked, and the page stays
    await expect(page.getByTestId('step-title')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(row('mic')).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('onboarding-permissions')).toBeVisible()
    // one picture for the whole page: the two sounds a recording is made of, each still until its row is on
    const art = page.getByTestId('record-art')
    const lane = (kind: string) => art.locator(`.ob-lane[data-channel="${kind}"]`)
    await expect(art.locator('.ob-lane-who')).toHaveText(['You', 'Everyone else'])
    await expect(lane('mic')).toHaveAttribute('data-active', 'false')
    await expect(lane('systemAudio')).toHaveAttribute('data-active', 'false')
    // any order: the calendar first is fine, and it neither opens Continue nor changes the picture
    await expect(allow('calendar')).toHaveText('Allow')
    await allow('calendar').click()
    await expect(row('calendar')).toHaveAttribute('data-state', 'done')
    await expect(row('calendar').getByTestId('permission-on')).toHaveText('On')
    await expect(go).toBeDisabled()
    await expect(art).toBeVisible()
    await expect(lane('mic')).toHaveAttribute('data-active', 'false')
    await allow('mic').click()
    await expect(row('mic')).toHaveAttribute('data-state', 'done')
    await expect(lane('mic')).toHaveAttribute('data-active', 'true')
    await expect(lane('systemAudio')).toHaveAttribute('data-active', 'false')
    // its button went with it: the next Allow is ready for the keyboard
    await expect(allow('systemAudio')).toBeFocused()
    await expect(go).toBeDisabled()
    await expect(later).toBeEnabled()
    expect(await fake(app, 'permissions')).toMatchObject({ mic: 'granted', systemAudio: 'unknown', calendar: 'granted' })
    await allow('systemAudio').click()
    await expect(row('systemAudio')).toHaveAttribute('data-state', 'done')
    await expect(lane('systemAudio')).toHaveAttribute('data-active', 'true')
    // both recording needs are on: Continue is live, though two optional rows are still open
    await expect(go).toBeEnabled()
    await expect(later).toHaveCount(0)
    expect(await fake(app, 'permissions')).toMatchObject({ mic: 'granted', systemAudio: 'granted' })
    await allow('notifications').click()
    await expect(row('notifications')).toHaveAttribute('data-state', 'done')
    await allow('accessibility').click()
    // only System Settings turns it on: the pane opens, and where to click takes the picture's place
    await expect(page.getByTestId('settings-guide')).toBeVisible()
    await expect(art).toHaveCount(0)
    await expect(page.getByTestId('settings-window-art')).toContainText('Accessibility')
    await expect(page.getByRole('region', { name: 'Turn on Yogurt in System Settings', exact: true })).toContainText('In Accessibility, find Yogurt and turn it on.')
    await expect(row('accessibility')).toHaveAttribute('data-state', 'away')
    await expect(row('accessibility').getByTestId('permission-waiting')).toHaveText('Finish in System Settings')
    await expect(allow('accessibility')).toHaveCount(0)
    expect((await fake(app, 'main') as { systemSettings: string[] }).systemSettings).toEqual([expect.stringContaining('Privacy_Accessibility')])
    // turned on there: noticed without a click (the poll), and Continue goes on
    await fake(app, 'permission', ['accessibility', 'granted'])
    await expect(row('accessibility')).toHaveAttribute('data-state', 'done', { timeout: 5000 })
    // on: the picture is back
    await expect(art).toBeVisible()
    await expect(page.getByTestId('settings-guide')).toHaveCount(0)
    await expect(go).toHaveText('Continue')
    await go.click()
    await finishFirstRun(page)
    expect(await fake(app, 'permissions')).toEqual({ mic: 'granted', systemAudio: 'granted', calendar: 'granted', notifications: 'granted', accessibility: 'granted' })
    // Open at login is on unless the last page's switch is turned off
    expect(settingsOf(dir)).toMatchObject({ welcomed: true, openAtLogin: true })
    await expect(page.getByTestId('finish-setup')).toHaveCount(0)
  } finally { await app.close() }
})

test('turned off before: the row says so, opens System Settings with the guide, notices it on return, and can reopen Yogurt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(dir, { YOGURT_FAKE_PERMISSIONS: 'denied', YOGURT_FAKE_CALENDAR: 'granted' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    const mic = permissionRow(page, 'mic')
    await expect(mic).toHaveAttribute('data-state', 'denied')
    await expect(mic.getByTestId('permission-detail')).toHaveText('Turned off before. Turn it on in System Settings.')
    await mic.getByTestId('permission-allow').click()
    const guide = page.getByTestId('settings-guide')
    await expect(guide).toContainText('In Microphone, find Yogurt and turn it on.')
    await expect(page.getByTestId('settings-window-art')).toContainText('Microphone')
    expect((await fake(app, 'main') as { systemSettings: string[] }).systemSettings).toEqual([expect.stringContaining('Privacy_Microphone')])
    await page.getByText('Still not working?', { exact: true }).click()
    await page.getByTestId('settings-guide-relaunch').click()
    await expect.poll(async () => (await fake(app, 'main') as { relaunched: number }).relaunched).toBe(1)
    await fake(app, 'permission', ['mic', 'granted'])
    await focus(page)
    await expect(mic).toHaveAttribute('data-state', 'done')
    // the call audio, turned off before too: no prompt pops up, its row waits for a click
    const audio = permissionRow(page, 'systemAudio')
    await expect(audio).toHaveAttribute('data-state', 'denied')
    // the call audio pane, and its own list
    await audio.getByTestId('permission-allow').click()
    await expect(guide).toContainText('under System Audio Recording Only, turn on Yogurt.')
    // it cannot be fixed right now: Continue stays shut, and "Set up later" goes on anyway
    await expect(page.getByTestId('step-continue')).toBeDisabled()
    await page.getByTestId('step-later').click()
    await expect(page.getByTestId('onboarding-dictation')).toBeVisible()
  } finally { await app.close() }
})

test('everything put off: home lists what is missing, essentials first, and can be put away until something new goes missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(dir, firstRun)
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    await page.getByTestId('step-later').click()
    await finishFirstRun(page)
    await page.getByTestId('finish-setup-open').click()
    const items = page.getByTestId('finish-setup-item')
    await expect(page.getByTestId('finish-setup-open')).toHaveAccessibleName('Finish setup')
    const rocket = page.getByTestId('finish-setup-open').locator('svg[data-icon="Rocket"]')
    await expect(rocket).toBeVisible()
    await expect(rocket).toHaveAttribute('aria-hidden', 'true')
    const count = page.getByTestId('finish-setup-open').locator('.search-group-count')
    await expect(count).toBeVisible()
    await expect(count).toHaveText('4')
    await expect(page.getByTestId('finish-setup').getByRole('heading')).toHaveText(['Finish setup'])
    await expect(items).toHaveCount(4)
    await expect(page.locator('[data-testid="finish-setup-item"][data-kind="calendar"]')).toHaveCount(0)
    await expect(items.nth(0)).toHaveAttribute('data-kind', 'mic')
    await expect(items.getByTestId('finish-setup-detail')).toHaveText(['Writes down what you say.', 'Writes down what other participants say.', 'Alerts you before meetings and when calls start.', 'Adds speaker names to your transcript.'])
    await expect(items.nth(1)).toHaveAttribute('data-kind', 'systemAudio')
    await expect(items.nth(2)).toHaveAttribute('data-kind', 'notifications')
    const originalHeight = await page.getByTestId('finish-setup').evaluate(el => el.getBoundingClientRect().height)
    for (const item of await items.all()) {
      await expect(item.locator('svg')).toHaveCount(0)
      await expect(item.getByTestId('finish-setup-fix')).toHaveText('Turn on')
      const detail = item.getByTestId('finish-setup-detail')
      await expect(detail).toBeVisible()
      expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await expect(page.getByTestId('finish-setup-close')).not.toHaveAttribute('title')
    await page.getByTestId('finish-setup-close').hover()
    await expect(page.getByRole('tooltip')).toHaveText('Close')
    expect(await page.locator('.finish-setup-controls button').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')))).toEqual(['More', 'Close'])
    await page.getByTestId('finish-setup-close').focus()
    expect(await page.getByTestId('finish-setup').evaluate(el => el.getBoundingClientRect().height)).toBe(originalHeight)
    expect(await page.getByTestId('finish-setup').evaluate(el => el.getBoundingClientRect().width)).toBe(340)
    // Closing the card never hides the sidebar checklist or writes dismissal state.
    await page.getByTestId('finish-setup-close').click()
    await expect(page.getByTestId('finish-setup')).toHaveCount(0)
    await expect(page.getByTestId('finish-setup-open')).toBeFocused()
    await expect(page.getByTestId('setup-hidden')).toHaveCount(0)
    await page.getByTestId('finish-setup-open').click()
    await page.getByTestId('finish-setup-more').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('finish-setup-hide')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('finish-setup-hide')).toHaveCount(0)
    await expect(page.getByTestId('finish-setup')).toBeVisible()
    await expect(page.getByTestId('finish-setup-more')).toBeFocused()
    // With More's hover label showing, Esc puts the label away first, then the card
    await page.getByTestId('finish-setup-more').hover()
    await expect(page.getByRole('tooltip')).toHaveText('More')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toBeHidden()
    await expect(page.getByTestId('finish-setup')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('finish-setup')).toHaveCount(0)
    await expect(page.getByTestId('finish-setup-open')).toBeVisible()
    await page.getByTestId('finish-setup-open').click()
    // a Mac prompt: Turn on asks, and the row goes
    await items.nth(0).getByTestId('finish-setup-fix').click()
    await expect(items).toHaveCount(3)
    await expect(count).toHaveText('3')
    expect((await fake(app, 'permissions') as Record<string, string>).mic).toBe('granted')
    // System Settings: the guide in a dialog, closed by itself once it is on
    await page.locator('[data-testid="finish-setup-item"][data-kind="accessibility"]').getByTestId('finish-setup-fix').click()
    await expect(page.getByTestId('permission-guide')).toBeVisible()
    await expect(page.getByTestId('permission-guide')).toContainText('Accessibility')
    await fake(app, 'permission', ['accessibility', 'granted'])
    await expect(page.getByTestId('permission-guide')).toHaveCount(0, { timeout: 5000 })
    await expect(items).toHaveCount(2)
    await expect(count).toHaveText('2')
    await page.getByTestId('finish-setup-more').click()
    await page.getByTestId('finish-setup-hide').click()
    await expect(page.getByTestId('finish-setup')).toHaveCount(0)
    await expect.poll(() => settingsOf(dir).setupDismissed).toEqual(['systemAudio', 'notifications'])
    await page.getByTestId('setup-undo').click()
    await expect(page.getByTestId('finish-setup-open')).toBeVisible()
    await expect(count).toHaveText('2')
    expect(settingsOf(dir).setupDismissed).toEqual([])
    await page.getByTestId('finish-setup-open').click()
    await page.getByTestId('finish-setup-more').click()
    await page.getByTestId('finish-setup-hide').click()
    await expect(page.getByTestId('finish-setup-open')).toHaveCount(0)
    // the mic turned off later: something new is missing, so it is back
    await fake(app, 'permission', ['mic', 'denied'])
    await focus(page)
    await expect(page.getByTestId('finish-setup-open')).toBeVisible()
    await page.getByTestId('finish-setup-open').click()
    await expect(items.nth(0)).toHaveAttribute('data-kind', 'mic')
    await expect(count).toHaveText('3')
    for (const kind of ['mic', 'systemAudio', 'notifications']) await fake(app, 'permission', [kind, 'granted'])
    await focus(page)
    await expect(page.getByTestId('finish-setup-open')).toHaveCount(0)
    await expect(page.getByTestId('finish-setup')).toHaveCount(0)
  } finally { await app.close() }
})

test('starting a recording without the mic says so under the note, with a button that turns it on; one never asked is asked then', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  // the mic was turned off; call audio was put off in the first run
  const app = await launchWith(dir, { YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_FAKE_MIC: 'denied' })
  try {
    const page = await app.firstWindow()
    await page.getByTestId('intro-next').click()
    await page.getByTestId('step-later').click()
    await finishFirstRun(page)
    await fake(app, 'permission', ['systemAudio', 'unknown'])
    await page.getByTestId('new-note').or(page.getByTestId('past-empty').getByRole('button')).first().click()
    const hint = page.getByTestId('rec-hint')
    await expect(hint).toHaveAttribute('data-code', 'no-mic')
    await expect(hint).toContainText("Yogurt can't hear your mic.")
    // call audio was never asked: asked as the recording started (the fake Mac says yes), so no message for it
    await expect.poll(async () => (await fake(app, 'permissions') as Record<string, string>).systemAudio).toBe('granted')
    await hint.getByTestId('rec-hint-fix').click()
    await expect(page.getByTestId('permission-guide')).toBeVisible()
    // never reopen mid-recording
    await expect(page.getByTestId('settings-guide-relaunch')).toHaveCount(0)
    await fake(app, 'permission', ['mic', 'granted'])
    await expect(page.getByTestId('permission-guide')).toHaveCount(0, { timeout: 5000 })
    await expect(hint).toContainText('Microphone is on. Your next recording uses it.')
  } finally { await app.close() }
})

test('a "no" at the Mac\'s prompt when recording starts says so too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await launchWith(dir, { YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_FAKE_ANSWER: 'deny' })
  try {
    const page = await app.firstWindow()
    // no permission to ask: the intro, dictation, the last page, then home
    await page.getByTestId('intro-next').click()
    await finishFirstRun(page)
    await fake(app, 'permission', ['systemAudio', 'unknown'])
    await page.getByTestId('new-note').or(page.getByTestId('past-empty').getByRole('button')).first().click()
    await expect(page.getByTestId('rec-hint')).toHaveAttribute('data-code', 'no-system-audio')
    await expect(page.getByTestId('rec-hint-fix')).toBeVisible()
  } finally { await app.close() }
})

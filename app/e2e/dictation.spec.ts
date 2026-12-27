import { openDetail, openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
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
    // Sounds, pasting and the spoken language are on their own page, which the main page goes back to.
    const options = page.getByTestId('settings-page-dictation-dictation-options')
    const inOptions = async (check: () => Promise<void>) => {
      await openDetail(page, 'dictation', 'dictation-options')
      await check()
      await page.getByTestId('settings-back').click()
      await expect(toggle).toBeVisible()
    }
    await inOptions(async () => {
      // the spoken language is here too, the same setting meetings use
      await expect(options.getByTestId('settings-spoken')).toHaveText('English only')
      // greyed out with the rest while dictation is off
      await expect(options.getByTestId('settings-spoken')).toBeDisabled()
      await expect(options.getByTestId('dictation-sounds')).toBeDisabled()
    })
    const mac = process.platform === 'darwin'
    await expect(page.getByTestId('dictation-shortcut')).toHaveAccessibleName(mac ? 'Shortcut: ⌘⇧ Space' : 'Shortcut: Ctrl+Shift+Space')
    await expect(page.getByTestId('dictation-shortcut')).toBeDisabled()
    await expect(page.getByTestId('dictation-history')).toBeVisible()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await inOptions(async () => {
      await expect(options.getByTestId('settings-spoken')).toBeEnabled()
      await expect(options.getByTestId('dictation-sounds')).toBeEnabled()
    })
    await expect(page.getByTestId('dictation-shortcut')).toHaveAccessibleName(mac ? 'Shortcut: ⌘⇧ Space' : 'Shortcut: Ctrl+Shift+Space')

    const chooser = page.getByTestId('dictation-shortcut')
    const presets = page.getByTestId('dictation-shortcut-presets')
    await chooser.press('Enter')
    await expect(chooser).toHaveAttribute('aria-pressed', 'true')
    const recorder = page.getByTestId('dictation-shortcut-recorder')
    await expect(recorder).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(chooser).toBeFocused()
    await presets.press('Enter')
    await expect(page.getByRole('option')).toHaveCount(mac ? 5 : 2)
    await page.keyboard.press('Escape')
    await expect(presets).toBeFocused()
    // the Globe key's own setting matters only when Fn is the shortcut
    await expect(page.getByTestId('dictation-fn-info')).toHaveCount(0)
    await presets.click()
    await page.getByRole('option', { name: 'Custom shortcut…', exact: true }).click()
    await expect(recorder).toBeFocused()
    await expect(chooser).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('a')
    await expect(page.getByTestId('dictation-recorder-cue').getByText(mac ? 'Add one more modifier, like ⇧ or ⌥.' : 'Add one more modifier, like Shift or Alt.', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(chooser).toHaveAccessibleName(mac ? 'Shortcut: ⌘⇧ Space' : 'Shortcut: Ctrl+Shift+Space')
    await chooser.click()
    await expect(recorder).toBeFocused()
    await page.keyboard.press('Backspace')
    await expect(chooser).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('dictation-settings')).toContainText('No shortcut set.')
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).dictation.shortcut).toBe('')

    // A full combination stays visible for confirmation; Enter saves it.
    await chooser.click()
    await expect(recorder).toBeFocused()
    await page.keyboard.press(mac ? 'Meta+Alt+KeyK' : 'Control+Alt+KeyK')
    await expect(recorder).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(chooser).toHaveAccessibleName(mac ? 'Shortcut: ⌘⌥K' : 'Shortcut: Ctrl+Alt+K')
    await expect(chooser).toHaveAttribute('aria-pressed', 'false')
    await expect(chooser).toBeFocused()
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).dictation).toMatchObject({ on: true, shortcut: 'CommandOrControl+Alt+K' })

    // Clearing a custom item must not restore the dropdown's initial recommendation.
    await chooser.click()
    await expect(recorder).toBeFocused()
    await page.keyboard.press('Backspace')
    await expect(chooser).toHaveText('Add shortcut')
    await expect(chooser).toBeFocused()
    await chooser.click()
    await expect(recorder).toBeFocused()
    await page.keyboard.down(mac ? 'Meta' : 'Control')
    await page.keyboard.down('Alt')
    await page.keyboard.down('KeyK')
    await page.keyboard.up(mac ? 'Meta' : 'Control')
    await page.keyboard.up('Alt')
    await page.keyboard.press('Enter')
    await page.keyboard.up('KeyK')
    await expect(chooser).toHaveAccessibleName(mac ? 'Shortcut: ⌘⌥K' : 'Shortcut: Ctrl+Alt+K')
    await expect(chooser).toHaveAttribute('aria-pressed', 'false')

    // a dictation lands in Recent dictations
    await expect(page.getByTestId('dictation-history')).toContainText('Your dictations appear here.')
    await fake(app, 'dictate', 2)
    await expect(page.getByTestId('dictation-item')).toHaveCount(1)
    await expect(page.getByTestId('dictation-item')).toContainText('please send the quarterly report')
    await expect.poll(() => fake<boolean>(app, 'dictationWindow')).toBe(false)
    await page.getByTestId('dictation-item').hover()
    await page.screenshot({ path: join(import.meta.dirname, '../test-results/dictation-settings.png') })
    await page.getByTestId('dictation-clear').click()
    await expect(page.getByTestId('dictation-item')).toHaveCount(0)

    // Saved words can still be managed after the shortcut is released.
    await fake(app, 'dictate', 2)
    await expect(page.getByTestId('dictation-item')).toHaveCount(1)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(chooser).toBeDisabled()
    await inOptions(() => expect(options.getByTestId('dictation-sounds')).toBeDisabled())
    await page.getByTestId('dictation-item').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByTestId('dictation-item')).toHaveCount(0)
    await expect(page.getByTestId('dictation-history')).toBeVisible()
    await expect(page.getByTestId('dictation-shortcut')).toHaveAccessibleName(mac ? 'Shortcut: ⌘⌥K' : 'Shortcut: Ctrl+Alt+K')
  } finally { await app.close() }
})

test('"Show what you\'re saying" is off until turned on, then the pill shows the words while they are said', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-dictation-words-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  try {
    await expect(page.getByTestId('home')).toBeVisible()
    await openFromCorner(page, 'settings-open', 'dictation')
    await page.getByTestId('dictation-toggle').click()
    await openDetail(page, 'dictation', 'dictation-options')
    const option = page.getByTestId('dictation-show-words')
    await expect(option).toHaveAccessibleName("Show what you're saying")
    await expect(option).toHaveAccessibleDescription('Your words appear in a small bar while you dictate.')
    await expect(option).toHaveAttribute('aria-checked', 'false')
    await expect.poll(() => app.windows().some(w => w.url().endsWith('#dictation'))).toBe(true)
    const pill = app.windows().find(w => w.url().endsWith('#dictation'))!
    // only the made-up speech below: a noisy room at the real microphone would keep the dots on
    await pill.evaluate(() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}) })
    const say = async () => {
      await fake(app, 'dictationTap')
      await expect(pill.getByTestId('dictation-pill')).toHaveAttribute('data-state', 'listening')
      await fake(app, 'dictationSay', 2)
    }
    const stop = async (items: number) => {
      // the second tap finishes it: the cleaned-up final words are what is kept
      await fake(app, 'dictationTap')
      await expect.poll(() => fake<boolean>(app, 'dictationWindow')).toBe(false)
      await page.getByTestId('settings-back').click()
      await expect(page.getByTestId('dictation-item')).toHaveCount(items)
      await expect(page.getByTestId('dictation-item').first()).toHaveText(/^please send the quarterly report to/)
      await openDetail(page, 'dictation', 'dictation-options')
    }

    // off: the pill as it was, with no words
    await say()
    await expect(pill.getByTestId('dictation-wave')).toBeVisible()
    await page.waitForTimeout(300)
    await expect(pill.getByTestId('dictation-words')).toHaveCount(0)
    await stop(1)

    await option.click()
    await expect(option).toHaveAttribute('aria-checked', 'true')
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).dictation.showWords).toBe(true)
    await say()
    await expect(pill.getByTestId('dictation-words')).toHaveText(/^please send the quarterly report to/)
    await fake(app, 'dictationSay', 1)
    // (the test computer's own microphone may add to the take, so more words may follow)
    await expect(pill.getByTestId('dictation-words')).toHaveText(/^please send the quarterly report to frigade before thursday/)
    await expect(pill.getByTestId('dictation-wave')).toBeVisible()
    // a pause with dictation still on: the dots that say more is coming fade and the words rest; going on brings them back
    await expect(pill.locator('.live-dots')).toHaveCSS('opacity', '1')
    // The same audio is read again while nothing new is said, and a real speech model writes it a little differently
    // each time (fake mode's repeat comes back as "Please send … thursday."): the words on the pill must not flash.
    // Watched: the same elements stay in place, none fades in again, and the text is letter for letter the same.
    const words = () => pill.evaluate(() => {
      const w = window as unknown as { was?: [ChildNode | null, ChildNode | null]; fades?: number }
      const track = document.querySelector('.dictation-track')!
      if (!w.was) {
        w.was = [track.firstChild, track.lastChild]; w.fades = 0
        document.addEventListener('animationstart', (e) => { if ((e.target as Element).closest('.dictation-track')) w.fades!++ })
      }
      return { same: track.firstChild === w.was[0] && track.lastChild === w.was[1], fades: w.fades, text: track.textContent, width: document.querySelector<HTMLElement>('.dictation-capsule')!.style.width }
    })
    // (the newest words have come in by now)
    await pill.waitForTimeout(500)
    const shown = (await words()).text
    await fake(app, 'dictationQuiet', 2)
    await expect(pill.getByTestId('dictation-pill')).toHaveAttribute('data-paused', '')
    await expect(pill.locator('.live-dots')).toHaveCSS('opacity', '0')
    await expect(pill.getByTestId('dictation-words')).toHaveText(/^please send the quarterly report to frigade before thursday/)
    expect(await words()).toMatchObject({ same: true, fades: 0, text: shown })
    // a click or a cough in the pause: read again in case it was a word, but the dots stay at rest and the pill as wide
    const resting = (await words()).width
    for (let i = 0; i < 3; i++) {
      await fake(app, 'dictationSay', 0.05)
      await fake(app, 'dictationQuiet', 0.9)
      await pill.waitForTimeout(150)
      expect(await words()).toEqual({ same: true, fades: 0, text: shown, width: resting })
      await expect(pill.getByTestId('dictation-pill')).toHaveAttribute('data-paused', '')
    }
    await fake(app, 'dictationSay', 1)
    await expect(pill.getByTestId('dictation-pill')).not.toHaveAttribute('data-paused')
    // going on: the new words come in after the ones that were there, which stay as they were written
    await expect(pill.getByTestId('dictation-words')).toHaveText(new RegExp(`^${shown} and book the`))
    expect((await words()).same).toBe(false)
    await expect(pill.locator('.live-dots')).toHaveCSS('opacity', '1')
    await stop(2)
    await expect(pill.getByTestId('dictation-words')).toHaveCount(0)
  } finally { await app.close() }
})

// ---- the first run's dictation page: asked once there, and never again by the sidebar ----

const firstRun = (userData: string) =>
  electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PERMISSIONS: 'granted', YOGURT_USER_DATA: userData } })
const saved = (userData: string) => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))
const offered = (page: Page) => page.evaluate(() => window.yogurt.dictation.offer())
const sidebarCard = (page: Page) => page.getByRole('article', { name: 'Dictate anywhere', exact: true, includeHidden: true })

test('the first run asks about dictation: Turn on turns it on, and the sidebar never offers it', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-dictation-'))
  const app = await firstRun(userData)
  const page = await app.firstWindow()
  try {
    const mac = process.platform === 'darwin'
    await page.getByTestId('intro-next').click()
    await expect(page.getByTestId('step-title')).toHaveText('Type with your voice')
    // a picture of holding the key, beside Settings' own picker; nothing is recorded here
    const art = page.getByTestId('dictation-art')
    await expect(art).toBeVisible()
    await expect(page.getByTestId('dictation-shortcut')).toBeEnabled()
    await expect(page.getByTestId('dictation-shortcut')).toHaveAccessibleName(mac ? 'Shortcut: ⌘⇧ Space' : 'Shortcut: Ctrl+Shift+Space')
    if (mac) {
      // Switching between one key and a chord keeps the same dictation running.
      const pill = art.getByTestId('dictation-pill')
      const original = await pill.elementHandle()
      const presets = page.getByTestId('dictation-shortcut-presets')
      await presets.click()
      await page.getByRole('option', { name: /Fn/ }).click()
      await expect(art.locator('kbd')).toHaveText(['Fn'])
      await presets.click()
      await page.getByRole('option', { name: /Default/ }).click()
      await expect(art.locator('kbd')).toHaveText(['⌘', '⇧', 'Space'])
      expect(await pill.evaluate((current, previous) => current === previous, original)).toBe(true)
    }
    // a shortcut no other running test holds: one that is taken keeps this page open to pick another
    await page.evaluate(() => window.yogurt.dictation.set({ shortcut: 'Control+Alt+Shift+F9' }))
    await page.getByTestId('dictation-turn-on').click()
    await expect(page.getByTestId('setup-ready')).toBeVisible()
    expect(saved(userData).dictation).toMatchObject({ on: true, shortcut: 'Control+Alt+Shift+F9' })
    // Back shows it on, with nothing left to answer
    await page.getByTestId('step-back').click()
    await expect(page.getByTestId('dictation-on')).toHaveText('On')
    await expect(page.getByTestId('dictation-turn-on')).toHaveCount(0)
    await page.getByTestId('dictation-continue').click()
    await expect(page.getByTestId('setup-open')).toHaveAccessibleName('Get started')
    await page.getByTestId('setup-open').click()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    expect(await offered(page)).toBeNull()
    // turned off again later: it was answered, so the card still never comes
    await page.evaluate(() => window.yogurt.dictation.set({ on: false }))
    expect(await offered(page)).toBeNull()
    await expect(sidebarCard(page)).toHaveCount(0)
  } finally { await app.close() }
})

test('"Not now" on the first run\'s dictation page leaves it off, and the sidebar never offers it', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-dictation-'))
  const app = await firstRun(userData)
  const page = await app.firstWindow()
  try {
    await page.getByTestId('intro-next').click()
    await page.getByTestId('dictation-later').click()
    await expect(page.getByTestId('setup-ready')).toBeVisible()
    await page.getByTestId('setup-open').click()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    expect(saved(userData).dictation?.on).toBeFalsy()
    expect(await offered(page)).toBeNull()
    await expect(sidebarCard(page)).toHaveCount(0)
  } finally { await app.close() }
})

import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function launch(root = mkdtempSync(join(tmpdir(), 'yogurt-update-')), version = '9.9.9', preview = false) {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js'), ...(preview ? ['--preview'] : [])], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: root,
    YOGURT_FAKE_UPDATE: version,
  } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page }
}
const restarts = (app: Awaited<ReturnType<typeof launch>>['app']) =>
  app.evaluate(() => (globalThis as any).__fake__.main().updateRestarts as number)

test('The corner button opens the approved menu by keyboard without a restart item or update dot', async () => {
  const { app, page } = await launch()
  try {
    const button = page.getByRole('button', { name: 'Help and settings' })
    const menu = page.getByRole('menu', { name: 'Yogurt menu' })
    const restart = page.getByTestId('update-restart')
    await expect(restart).toHaveAccessibleName('Restart to update')
    await expect(restart).toBeEnabled()
    await expect(button).not.toHaveAccessibleDescription('Update ready')
    await expect(page.getByTestId('corner-notice-dot')).toHaveCount(0)
    await expect(page.getByTestId('sidebar-update-dot')).toHaveCount(0)
    await expect(page.getByTestId('update-toast')).toHaveCount(0)
    expect(await button.getAttribute('title')).toBeNull()
    const tip = page.getByRole('tooltip')
    await button.hover()
    await expect(tip).toHaveText('Help and settings')
    await page.mouse.move(600, 80)
    await expect(tip).toBeHidden()
    await page.keyboard.press('Tab')
    await button.focus()
    await expect(tip).toHaveText('Help and settings')
    for (const key of ['Enter', 'Space']) {
      await button.focus()
      await page.keyboard.press(key)
      await expect(menu.getByRole('menuitem')).toHaveText([
        /What's new/, 'Star us on GitHub', 'Join Discord', 'iOS and Watch beta', /Keyboard shortcuts/,
        'Send feedback', 'Shared links', /Trash/, /Settings/,
      ])
      await expect(menu.getByTestId('update-restart')).toHaveCount(0)
      await expect(tip).toBeHidden()
      await expect(menu.getByRole('separator')).toHaveCount(1)
      await expect(menu.getByTestId('corner-trash')).toHaveAccessibleName('Trash')
      await expect(menu.getByTestId('corner-trash').locator('kbd')).toHaveText(process.platform === 'darwin' ? '⌘3' : 'Ctrl+3')
      await expect(menu.getByTestId('settings-open').locator('kbd')).toHaveText(process.platform === 'darwin' ? '⌘,' : 'Ctrl+,')
      await page.keyboard.press('Home')
      await expect(menu.getByRole('menuitem').first()).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(menu.getByRole('menuitem', { name: 'Star us on GitHub' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(button).toBeFocused()
    }
    await button.click()
    await page.getByTestId('corner-shortcuts').click()
    await expect(page.getByTestId('shortcuts-dialog').getByRole('textbox')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
    expect(await restarts(app)).toBe(0)
    await restart.click()
    await expect.poll(() => restarts(app)).toBe(1)
    await expect(restart).toHaveCount(0)
    await button.click()
    await expect(menu.getByRole('menuitem')).toHaveCount(9)
    const news = menu.getByRole('menuitem', { name: "What's new", exact: true })
    await expect(news.locator('.corner-row-dot')).toBeVisible()
    await news.click()
    await expect(menu).toHaveCount(0)
    await button.click()
    await expect(news.locator('.corner-row-dot')).toHaveCount(0)
  } finally { await app.close() }
})

test('a row appearing beneath the pointer stays neutral and the keyboard can highlight immediately', async () => {
  const { app, page } = await launch(undefined, '')
  try {
    // Stretch the real entrance so the menu is still arriving for the whole test.
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.addStyleTag({ content: '.menu-entry.corner-menu { transition-duration: 40s; transition-timing-function: linear; clip-path: none; }' })
    const button = page.getByTestId('corner-menu-button'), menu = page.getByTestId('corner-menu')
    const last = menu.getByTestId('settings-open')
    // The menu now opens in place above its button, so rest the pointer where its last row, Settings, will appear, then open it without moving.
    await expect(page.locator('.sidebar-update')).toHaveCount(0)
    await button.click()
    const point = await last.evaluate(el => {
      const box = el.getBoundingClientRect()
      return { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) }
    })
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await page.mouse.move(point.x, point.y)
    await button.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      const at = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1, clientX: x + width / 2, clientY: y + height / 2 }
      el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', isPrimary: true }))
      el.dispatchEvent(new MouseEvent('mousedown', at))
      el.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'mouse', isPrimary: true }))
      el.dispatchEvent(new MouseEvent('mouseup', at))
      el.dispatchEvent(new MouseEvent('click', at))
    })
    await expect.poll(() => last.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point)).toBe(true)
    await expect(last).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(last).not.toHaveAttribute('data-highlighted', '')
    // A click leaves focus on the button until the next frame, when the menu takes it. A key sent before that
    // frame goes to the button, which ignores Home. The entrance is still running, so this is still "immediately".
    await expect(menu).toBeFocused()
    await page.keyboard.press('Home')
    const first = menu.getByRole('menuitem').first()
    await expect(first).toBeFocused()
    await expect(first).toHaveAttribute('data-highlighted', '')
    await expect(first).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(menu).toHaveAttribute('data-suppress-hover', 'true')
    await page.mouse.move(point.x + 2, point.y)
    await expect(menu).not.toHaveAttribute('data-suppress-hover', 'true')
    await expect(last).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  } finally { await app.close() }
})

async function checkBlockedRestart(page: Awaited<ReturnType<typeof launch>>['page'], reason: string) {
  const restart = page.getByTestId('update-restart')
  const tip = page.getByRole('tooltip').filter({ hasText: reason })
  await expect(restart).toHaveAccessibleName('Restart to update')
  await expect(restart).toHaveAccessibleDescription(reason)
  await expect(restart).toHaveAttribute('aria-disabled', 'true')
  await expect(restart).not.toHaveAttribute('disabled')
  await expect(restart.locator('svg')).toHaveAttribute('data-icon', 'ArrowLeft')
  const background = await restart.evaluate(el => getComputedStyle(el).backgroundColor)
  await restart.hover()
  await expect(tip).toBeInViewport({ ratio: 1 })
  await expect.poll(() => tip.evaluate(el => {
    const button = document.querySelector('[data-testid="update-restart"]')!.getBoundingClientRect()
    const popup = el.getBoundingClientRect()
    const edge = el.matches(':dir(rtl)') ? 'right' : 'left'
    return { offset: popup[edge] - button[edge], gap: button.top - popup.bottom }
  })).toEqual({ offset: 0, gap: 6 })
  await expect(restart).toHaveCSS('cursor', 'default')
  await expect(restart).toHaveCSS('background-color', background)
  await expect(restart.locator('.sidebar-restart-arrow')).toHaveCSS('transform', 'none')
  // A normal Playwright click waits for aria-disabled to clear.
  await restart.click({ force: true })
  await page.mouse.move(600, 80)
  await page.getByTestId('corner-menu-button').focus()
  await expect(tip).toBeHidden()
  await page.keyboard.press('Shift+Tab')
  await expect(restart).toBeFocused()
  await expect(tip).toBeVisible()
  await expect(restart.locator('.sidebar-restart-arrow')).toHaveCSS('transform', 'none')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await expect(restart).toHaveText('Restart to update')
  await expect(page.getByTestId('update-restart-error')).toHaveCount(0)
}

test('recording and pause explain why restart is disabled until stopped', async () => {
  const { app, page } = await launch()
  try {
    const restart = page.getByTestId('update-restart')
    await expect(restart).toBeEnabled()
    await page.getByTestId('sidebar-resize').press('Home')
    await expect(page.getByTestId('sidebar-resize')).toHaveAttribute('aria-valuenow', '180')
    const before = await restart.boundingBox()
    await page.evaluate(() => window.yogurt.meetings.start(null))
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await expect(page.getByTestId('note-menu-button')).toBeVisible()
    await checkBlockedRestart(page, 'You can restart after recording')
    expect(await restart.boundingBox()).toEqual(before)
    expect(await page.evaluate(() => window.yogurt.updates.restart())).toBe('blocked')
    expect(await page.evaluate(() => window.yogurt.permissions.relaunch())).toBe(false)
    await page.getByTestId('note-pause').click()
    await expect(page.getByTestId('note-pause')).toHaveAccessibleName('Resume recording')
    expect(await page.evaluate(() => window.yogurt.updates.restart())).toBe('blocked')
    await checkBlockedRestart(page, 'You can restart after recording')
    await page.getByTestId('note-stop').click()
    await expect(restart).toBeEnabled()
    await expect(restart).toHaveAccessibleDescription('')
    expect(await restart.boundingBox()).toEqual(before)
    expect(await restarts(app)).toBe(0)
    await restart.click()
    await expect.poll(() => restarts(app)).toBe(1)
  } finally { await app.close() }
})

test('dictation protects the sidebar and Settings until the words are delivered', async () => {
  test.skip(process.platform === 'linux', 'Dictation is available on Mac and Windows')
  const { app, page } = await launch()
  try {
    await page.evaluate(() => window.yogurt.dictation.set({ on: true }))
    await expect.poll(() => app.windows().some(w => w.url().endsWith('#dictation'))).toBe(true)
    const pill = app.windows().find(w => w.url().endsWith('#dictation'))!
    await pill.evaluate(() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}) })
    await page.evaluate(() => window.yogurt.nav.go('/settings/general/updates'))
    const settings = page.getByTestId('updates-restart')
    await expect(settings).toBeEnabled()
    await app.evaluate(() => (globalThis as any).__fake__.dictationTap())
    const reminder = 'Restart after dictation'
    await expect(page.getByTestId('update-restart')).toHaveAttribute('aria-description', 'You can restart after dictation')
    await expect(page.getByTestId('updates').getByText(reminder)).toBeVisible()
    await expect(settings).toBeDisabled()
    await expect(page.getByTestId('update-restart')).toBeDisabled()
    expect(await page.evaluate(() => window.yogurt.updates.restart())).toBe('blocked')
    expect(await page.evaluate(() => window.yogurt.permissions.relaunch())).toBe(false)
    await app.evaluate(() => {
      const fake = (globalThis as any).__fake__
      fake.dictationSay(1)
      fake.dictationTap()
    })
    await expect(settings).toBeEnabled()
    await expect(page.getByTestId('update-restart')).toBeEnabled()
    await expect(page.getByText(reminder)).toHaveCount(0)
    await expect(page.getByTestId('update-restart-error')).toHaveCount(0)
    expect(await restarts(app)).toBe(0)
  } finally { await app.close() }
})

test('preview explains the dictation block at minimum width and restores restart without using the mic', async () => {
  const { app, page } = await launch(undefined, '999.0.0', true)
  try {
    await page.getByTestId('sidebar-resize').press('Home')
    await expect(page.getByTestId('sidebar-resize')).toHaveAttribute('aria-valuenow', '180')
    await page.evaluate(() => window.yogurt.nav.go('/settings/general/updates'))
    const settings = page.getByTestId('updates-restart')
    const restart = page.getByTestId('update-restart')
    // Playwright's key presses skip before-input-event, where preview listens, so send the shortcut as native input.
    const shortcut = () => app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const modifiers: ('meta' | 'control' | 'shift')[] = [process.platform === 'darwin' ? 'meta' : 'control', 'shift']
      for (const type of ['keyDown', 'keyUp'] as const) contents.sendInputEvent({ type, keyCode: 'D', modifiers })
    })
    await expect(settings).toBeEnabled()
    await settings.click()
    await expect(page.getByTestId('update-restart')).toHaveText('Restarting…')
    await shortcut()
    await expect(settings).toBeDisabled()
    await expect(page.getByTestId('updates').getByText('Restart after dictation')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
    await checkBlockedRestart(page, 'You can restart after dictation')
    await shortcut()
    await expect(restart).toBeEnabled()
    await expect(restart).toBeFocused()
    await expect(restart).toHaveAccessibleDescription('')
    await expect(page.getByRole('tooltip')).toBeHidden()
    await expect(page.getByTestId('update-restart-error')).toHaveCount(0)
    expect(await restarts(app)).toBe(0)
    await page.keyboard.press('Enter')
    await expect(restart).toHaveText('Restarting…')
    await expect.poll(() => restarts(app)).toBe(1)
  } finally { await app.close() }
})

test('preview shows the spinner, then returns on the new version without the bar', async () => {
  const { app, page } = await launch(undefined, '999.0.0', true)
  try {
    const restart = page.getByTestId('update-restart')
    await expect(restart).toBeEnabled()
    await restart.click()
    await expect(restart).toBeDisabled()
    await expect(restart).toHaveAccessibleName('Restarting…')
    await expect(restart.locator('svg')).toHaveAttribute('data-icon', 'LoaderCircle')
    await expect(restart.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    await expect(restart).toHaveCount(0)
    expect(await restarts(app)).toBe(1)
    expect(await page.evaluate(() => window.yogurt.updates.status())).toMatchObject({ state: 'latest', version: '999.0.0' })
  } finally { await app.close() }
})

test('a cancelled quit unlocks the bar without a failure toast', async () => {
  const { app, page } = await launch()
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('updates:restart')
      ipcMain.handle('updates:restart', () => 'blocked')
    })
    const restart = page.getByTestId('update-restart')
    await restart.click()
    await expect(restart).toBeEnabled()
    await expect(restart).toHaveText('Restart to update')
    await expect(restart.locator('svg')).toHaveAttribute('data-icon', 'ArrowLeft')
    await expect(page.getByTestId('update-restart-error')).toHaveCount(0)
  } finally { await app.close() }
})

for (const failure of ['false', 'reject'] as const) test(`keeps the update ready when restart returns ${failure}`, async () => {
  const { app, page } = await launch()
  try {
    await app.evaluate(({ ipcMain }, failure) => {
      ipcMain.removeHandler('updates:restart')
      let attempts = 0
      ipcMain.handle('updates:restart', () => {
        if (++attempts > 2) return true
        if (failure === 'reject') throw new Error('unavailable')
        return false
      })
    }, failure)
    const restart = page.getByTestId('update-restart')
    const error = page.getByTestId('update-restart-error')
    for (let attempt = 0; attempt < 2; attempt++) {
      await restart.click()
      await expect(restart).toBeEnabled()
      await expect(error).toHaveText(["Yogurt couldn't restart."])
      await expect(error).toBeVisible()
      await expect(page.locator('.sidebar-update')).toHaveText('Restart to update')
      await expect(restart.locator('svg')).toHaveAttribute('data-icon', 'ArrowLeft')
    }
    await restart.click()
    await expect(restart).toBeDisabled()
    await expect(restart).toHaveAccessibleName('Restarting…')
    await expect(restart.locator('svg')).toHaveAttribute('data-icon', 'LoaderCircle')
    await expect(error).toHaveCount(0, { timeout: 2000 })
    await page.getByTestId('corner-menu-button').click()
    await expect(page.getByTestId('corner-menu')).toBeVisible()
    await expect(page.getByTestId('corner-menu').getByRole('alert')).toHaveCount(0)
    expect(await restarts(app)).toBe(0)
  } finally { await app.close() }
})

test('only a newly ready, visible restart button fades in', async () => {
  const { app, page } = await launch(undefined, '')
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    // Stretch the entrance so an unintended replay is still observable after each interaction.
    await page.addStyleTag({ content: '.sidebar-update { --dur-base: 60s; }' })
    const bar = page.locator('.sidebar-update')
    const restart = page.getByTestId('update-restart')
    const publish = (next?: string, restartBlocked?: 'dictation' | 'recording') =>
      app.evaluate(({ BrowserWindow }, data) => {
        for (const win of BrowserWindow.getAllWindows()) win.webContents.send('updates:status', {
          version: '1.0.0', state: data.next ? 'ready' : 'idle', on: true, available: true, ...data,
        })
      }, { next, restartBlocked })
    await publish('2.0.0')
    await expect(restart).toBeEnabled()
    await restart.focus()
    await expect(restart).toBeFocused()
    expect(await bar.evaluate(el => el.getAnimations().map(a => (a as CSSTransition).transitionProperty))).toEqual(['opacity'])
    await bar.evaluate(el => el.getAnimations().forEach(a => a.finish()))
    await publish('2.0.0')
    await page.evaluate(() => window.yogurt.nav.go('/trash'))
    await expect(page.getByTestId('trash-page')).toBeVisible()
    await expect(bar).toHaveCSS('opacity', '1')
    await page.getByTestId('sidebar-collapse').press('Enter')
    await expect(bar).toHaveCSS('opacity', '1')
    await publish()
    await expect(bar).toHaveCount(0)
    await publish('3.0.0')
    await expect(page.getByTestId('sidebar-update-dot')).toBeVisible()
    await expect(bar).toHaveCSS('opacity', '1')
    await page.getByTestId('sidebar-expand').press('ArrowDown')
    await expect(restart).toBeInViewport()
    await expect(bar).toHaveCSS('opacity', '1')
    await page.getByTestId('sidebar-expand').click()
    await expect(page.getByTestId('sidebar-collapse')).toBeVisible()
    await expect(bar).toHaveCSS('opacity', '1')
    for (const blocked of ['recording', 'dictation'] as const) {
      await publish('4.0.0', blocked)
      await expect(restart).toHaveAccessibleDescription(`You can restart after ${blocked}`)
      await expect(bar).toHaveCSS('opacity', '1')
      await publish('4.0.0')
      await expect(restart).toBeEnabled()
      await expect(bar).toHaveCSS('opacity', '1')
    }
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('updates:restart')
      let attempts = 0
      ipcMain.handle('updates:restart', () => ++attempts === 1 ? 'blocked' : false)
    })
    await restart.click()
    await expect(restart).toBeEnabled()
    await expect(bar).toHaveCSS('opacity', '1')
    await restart.click()
    await expect(page.getByTestId('update-restart-error')).toBeVisible()
    await expect(bar).toHaveCSS('opacity', '1')
  } finally { await app.close() }
})

test('only a live ready status shows the bar, even after a previous download', async () => {
  const { app, page } = await launch()
  try {
    const restart = page.getByTestId('update-restart')
    await expect(restart).toBeEnabled()
    const ready = await page.evaluate(() => window.yogurt.updates.status())
    for (const state of ['error', 'idle', 'checking', 'latest', 'downloading', 'ready']) {
      await app.evaluate(({ BrowserWindow }, status) => {
        for (const win of BrowserWindow.getAllWindows()) win.webContents.send('updates:status', status)
      }, { ...ready, state })
      if (state === 'ready') await expect(restart).toBeEnabled()
      else await expect(page.locator('.sidebar-update')).toHaveCount(0)
    }
    expect(await restarts(app)).toBe(0)
  } finally { await app.close() }
})

test('a narrow sidebar wraps the action above the corner and keeps folders scrollable', async () => {
  const { app, page } = await launch()
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByTestId('sidebar-resize').press('Home')
    await expect(page.getByTestId('sidebar-resize')).toHaveAttribute('aria-valuenow', '180')
    await page.evaluate(async () => {
      for (let i = 0; i < 24; i++) await window.yogurt.folders.create('Project ' + i)
      await window.yogurt.settings.setLanguage('de')
    })
    const restart = page.getByTestId('update-restart')
    await expect(restart).toHaveText('Zum Aktualisieren neu starten')
    await expect(page.getByTestId('sidebar-folder-open')).toHaveCount(24)
    await expect(restart).toHaveCSS('transition-duration', '0s')
    const label = restart.locator('span[aria-live]')
    expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight > parseFloat(getComputedStyle(el).lineHeight))).toBe(true)
    const body = page.locator('.workspace-sidebar-body')
    const before = (await restart.boundingBox())!
    await body.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(page.getByTestId('sidebar-folder-open').last()).toBeInViewport()
    expect(await restart.boundingBox()).toEqual(before)
    const folders = (await body.boundingBox())!
    expect(folders.y + folders.height).toBeLessThanOrEqual(before.y)
    expect(before.y + before.height).toBeLessThan((await page.getByTestId('corner-menu-button').boundingBox())!.y)
    const arrow = restart.locator('svg')
    // The source glyph points left. Check the rendered direction including any CSS reflection.
    const pointsRight = () => arrow.evaluate(el => (el as SVGSVGElement).getScreenCTM()!.a < 0)
    expect(await pointsRight()).toBe(true)
    await page.evaluate(() => window.yogurt.settings.setLanguage('ar'))
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    expect(await pointsRight()).toBe(false)
    expect((await arrow.boundingBox())!.x).toBeLessThan((await label.boundingBox())!.x)
  } finally { await app.close() }
})

test('the collapsed sidebar signals the update and peeking reveals the bar alongside the AI download', async () => {
  const { app, page } = await launch()
  try {
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      const state = { phase: 'ready', fraction: 1, notesUpgradeDownloading: true, notesUpgradeFraction: .27 }
      ipcMain.removeHandler('setup:state'); ipcMain.handle('setup:state', () => state)
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('setup:state', state)
    })
    await expect(page.getByTestId('notes-setup-open')).toBeVisible()
    for (const width of [1200, 800, 720]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 800), width)
      await expect.poll(() => page.evaluate(() => {
        const corner = document.querySelector('[data-testid="corner-menu-button"]')!.getBoundingClientRect()
        const ai = document.querySelector('[data-testid="notes-setup-open"]')!.getBoundingClientRect()
        const action = document.querySelector('#workspace-actions button')!.getBoundingClientRect()
        const hidden = !!document.querySelector('.sidebar-collapsed')
        return corner.width >= 28 && (hidden ? corner.right <= 0 : corner.top > ai.bottom) && ai.width >= 44 && ai.right <= action.left && action.right <= innerWidth
      })).toBe(true)
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const toggle = page.getByTestId('sidebar-expand')
    const badge = toggle.getByTestId('sidebar-update-dot')
    const restart = page.getByTestId('update-restart')
    await expect(badge).toBeInViewport()
    await expect(toggle).toHaveAccessibleDescription('Update ready')
    await expect(restart).not.toBeInViewport()
    await toggle.press('ArrowDown')
    await expect(restart).toBeInViewport()
    await expect(badge).toHaveCount(0)
    await expect(toggle).not.toHaveAccessibleDescription('Update ready')
    await page.getByTestId('corner-menu-button').click()
    await expect(page.getByTestId('corner-menu')).toHaveCSS('transform', 'none')
    await page.keyboard.press('Escape')
    await app.evaluate(() => (globalThis as any).__fake__.manyMeetings({ n: 1, clean: true }))
    await page.evaluate(async () => {
      const [card] = await window.yogurt.meetings.cards({ limit: 1 })
      await window.yogurt.meetings.trash(card.id)
      await window.yogurt.meetings.start(null)
      await window.yogurt.nav.go('/trash')
    })
    await expect(page.getByTestId('trash-empty')).toBeVisible()
    await expect(page.getByTestId('recording-return')).toBeVisible()
    for (const locale of ['en', 'de', 'ar']) {
      await page.evaluate(locale => window.yogurt.settings.setLanguage(locale), locale)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      for (const collapsed of [false, true]) {
        const toggle = page.locator('.workspace-sidebar-toggle')
        if (await toggle.getAttribute('aria-expanded') !== String(!collapsed)) await toggle.click()
        const corner = page.getByTestId('corner-menu-button')
        if (collapsed) await expect(corner).not.toBeInViewport()
        else await expect(corner).toBeInViewport()
        await expect.poll(() => page.evaluate((collapsed) => {
          const controls = [...document.querySelectorAll<HTMLElement>('#workspace-sidebar:not([inert]) [data-testid="corner-menu-button"], [data-testid="notes-setup-open"], [data-testid="rec-bar"] button, [data-testid="trash-empty"], .workspace-sidebar-toggle')]
          const errors = controls.flatMap((control, index) => {
            const box = control.getBoundingClientRect()
            const fits = box.width >= (control.closest('[data-testid="rec-bar"]') || control.matches('.workspace-sidebar-toggle, .corner-trigger') ? 28 : 44)
              && box.height >= 28
              && box.x >= 0 && box.right <= innerWidth
              && control.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
              && controls.slice(index + 1).every(other => {
                const rect = other.getBoundingClientRect()
                return box.right <= rect.x || box.x >= rect.right || box.bottom <= rect.y || box.y >= rect.bottom
              })
            return fits ? [] : [{ control: control.dataset.testid, box: box.toJSON() }]
          })
          return { count: controls.length, errors }
        }, collapsed)).toEqual({ count: collapsed ? 8 : 9, errors: [] })
      }
    }
  } finally { await app.close() }
})


test('Later survives a renderer reload and the sidebar and Settings still offer restart', async () => {
  const { app, page } = await launch()
  try {
    const restart = page.getByTestId('update-restart')
    await expect(restart).toBeEnabled()
    await page.evaluate(() => window.yogurt.updates.later())
    await expect(restart).toBeEnabled()
    expect(await restarts(app)).toBe(0)
    await page.reload(); await expect(page.getByTestId('home')).toBeVisible()
    await expect(restart).toBeEnabled()
    await page.evaluate(() => window.yogurt.nav.go('/settings/general/updates'))
    await expect(page.getByTestId('updates-restart')).toBeVisible()
    await expect(page.getByTestId('updates-state')).toHaveAttribute('data-state', 'ready')
    await expect(page.getByTestId('updates-toggle')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('updates-restart').click()
    await expect(restart).toHaveCount(0)
    await expect.poll(() => restarts(app)).toBe(1)
  } finally { await app.close() }
})

test('opening What\'s new marks that release read independently of the restart bar', async () => {
  // Use the real fake updater for both reads and broadcasts, above Electron's development version.
  const { app, page } = await launch(undefined, '999.0.0')
  try {
    const restart = page.getByTestId('update-restart')
    await expect(restart).toBeVisible()
    const button = page.getByTestId('corner-menu-button')
    const news = page.getByRole('menuitem', { name: "What's new", exact: true })
    const newsDot = news.locator('.corner-row-dot')
    await button.click()
    await expect(news).toHaveText("What's new")
    await expect(news).toHaveAccessibleDescription('New')
    await expect(newsDot).toBeVisible()
    await news.click()
    await expect(page.getByTestId('corner-menu')).toHaveCount(0)
    await page.reload()
    await button.click()
    await expect(news).toHaveAccessibleDescription('')
    await expect(newsDot).toHaveCount(0)
    await expect(page.getByTestId('corner-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('corner-menu')).toHaveCount(0)
    await page.evaluate(() => window.yogurt.updates.later())
    await expect(restart).toBeEnabled()
    const state = await page.evaluate(() => window.yogurt.updates.status())
    expect(state).toMatchObject({ next: '999.0.0', dismissed: true })
    await restart.click()
    await expect.poll(() => restarts(app)).toBe(1)
    await expect(restart).toHaveCount(0)
    await expect(button).not.toHaveAccessibleDescription('Update ready')
    await app.evaluate(({ BrowserWindow }, previous) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('updates:status', {
        ...previous, version: '999.0.0', next: '999.0.1', dismissed: false,
      })
    }, state)
    await expect(restart).toBeEnabled()
    await page.getByTestId('corner-menu-button').click()
    await expect(restart).toBeEnabled()
    await expect(news).toHaveText("What's new")
    await expect(news).toHaveAccessibleDescription('New')
    await expect(restart).toHaveText('Restart to update')
    await expect(newsDot).toBeVisible()

  } finally { await app.close() }
})

test('restarting the app offers the same ready version again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'yogurt-update-session-'))
  const first = await launch(root)
  try {
    await expect(first.page.getByTestId('update-restart')).toBeVisible()
    await first.page.getByTestId('corner-menu-button').click()
    await first.page.keyboard.press('Escape')
    await expect(first.page.getByTestId('update-restart')).toBeVisible()
  } finally { await first.app.close() }
  const second = await launch(root)
  try {
    expect((await second.page.evaluate(() => window.yogurt.updates.status())).state).toBe('ready')
    await expect(second.page.getByTestId('update-restart')).toBeVisible()
    await second.page.getByTestId('corner-menu-button').click()
    await expect(second.page.getByTestId('update-restart')).toHaveText('Restart to update')
    await second.page.keyboard.press('Escape')
    await expect(second.page.getByTestId('update-restart')).toBeVisible()
  }
  finally { await second.app.close() }
})

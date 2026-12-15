import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { seedAgendaAtNoon, selectUpcomingAgendaDay } from './agendaDate'

test('agenda keeps cached days immediate, deduplicates pending reads and shows two quiet skeletons only for uncached days', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-loading-')),
  } })
  try {
    const page = await app.firstWindow()
    await seedAgendaAtNoon(app, page)
    await expect(page.getByTestId('event').filter({ hasText: 'Team standup' })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const reads = { calls: [] as number[], comingUp: 0, pending: new Map<number, (value: unknown) => void>() }
      ;(globalThis as unknown as { agendaReads: typeof reads }).agendaReads = reads
      ipcMain.removeHandler('calendar:coming-up')
      ipcMain.handle('calendar:coming-up', () => { reads.comingUp++; return { status: 'granted', events: [] } })
      ipcMain.removeHandler('calendar:day')
      ipcMain.handle('calendar:day', (_e, at: number) => {
        reads.calls.push(at)
        return new Promise((resolve) => reads.pending.set(at, resolve))
      })
    })
    const tomorrow = () => selectUpcomingAgendaDay(page, 1)
    const today = page.getByRole('button', { name: 'Today', exact: true })
    await tomorrow()
    await expect(page.getByTestId('agenda-skeleton')).toHaveCount(2)
    await expect(page.getByTestId('event')).toHaveCount(0)
    expect(await page.getByTestId('agenda-skeleton').first().evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    expect(await app.evaluate(() => (globalThis as unknown as { agendaReads: { comingUp: number } }).agendaReads.comingUp)).toBe(0)
    await today.click()
    await expect(page.getByTestId('event').filter({ hasText: 'Team standup' })).toBeVisible()
    await expect(page.getByTestId('agenda-skeleton')).toHaveCount(0)
    await tomorrow()
    await expect(page.getByTestId('agenda-skeleton')).toHaveCount(2)
    const calls = await app.evaluate(() => (globalThis as unknown as { agendaReads: { calls: number[] } }).agendaReads.calls)
    expect(calls).toHaveLength(2) // Tomorrow and quiet refresh of cached Today; no duplicate Tomorrow.
    await app.evaluate(() => {
      const reads = (globalThis as unknown as { agendaReads: { calls: number[]; pending: Map<number, (value: unknown) => void> } }).agendaReads
      const at = reads.calls[0]
      reads.pending.get(at)!({ status: 'granted', events: [{ id: 'new-day', title: 'Tomorrow review', start: at, end: at + 30 * 60_000, attendees: [], url: null }] })
    })
    await expect(page.getByTestId('event').filter({ hasText: 'Tomorrow review' })).toBeVisible()
    // A late answer for the day we left must not replace the selected date.
    await app.evaluate(() => {
      const reads = (globalThis as unknown as { agendaReads: { calls: number[]; pending: Map<number, (value: unknown) => void> } }).agendaReads
      reads.pending.get(reads.calls[1])!({ status: 'granted', events: [] })
    })
    await expect(page.getByTestId('event').filter({ hasText: 'Tomorrow review' })).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByTestId('event').filter({ hasText: 'Tomorrow review' })).toBeVisible()
    await expect(page.getByTestId('agenda-skeleton')).toHaveCount(0)
  } finally { await app.close() }
})

test('a granted response started before access was revoked cannot refill the calendar cache', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-revoked-')),
  } })
  try {
    const page = await app.firstWindow()
    await seedAgendaAtNoon(app, page)
    await expect(page.getByTestId('event').first()).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const pending: Array<{ at: number; resolve: (value: unknown) => void }> = []
      ;(globalThis as unknown as { agendaPending: typeof pending }).agendaPending = pending
      ipcMain.removeHandler('calendar:day')
      ipcMain.handle('calendar:day', (_e, at: number) => new Promise((resolve) => pending.push({ at, resolve })))
    })
    await selectUpcomingAgendaDay(page, 1)
    await selectUpcomingAgendaDay(page, 2)
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { agendaPending: unknown[] }).agendaPending.length)).toBe(2)
    await app.evaluate(() => {
      const pending = (globalThis as unknown as { agendaPending: Array<{ at: number; resolve: (value: unknown) => void }> }).agendaPending
      pending[1].resolve({ status: 'denied', events: [] })
    })
    await expect(page.getByTestId('calendar-off')).toContainText('Calendar access is off')
    await app.evaluate(() => {
      const pending = (globalThis as unknown as { agendaPending: Array<{ at: number; resolve: (value: unknown) => void }> }).agendaPending
      const { at, resolve } = pending[0]
      resolve({ status: 'granted', events: [{ id: 'stale', title: 'Stale event', start: at, end: at + 60_000, attendees: [], url: null }] })
    })
    await selectUpcomingAgendaDay(page, 1)
    await expect(page.getByTestId('agenda-skeleton')).toHaveCount(2)
    await expect(page.getByTestId('event')).toHaveCount(0)
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { agendaPending: unknown[] }).agendaPending.length)).toBe(3)
  } finally { await app.close() }
})

test('agenda uses each date once while preserving Today and Tomorrow labels', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-date-')),
  } })
  try {
    const page = await app.firstWindow()
    await seedAgendaAtNoon(app, page)
    await expect(page.getByTestId('home')).toBeVisible()
    const heading = page.locator('.agenda-day h3'), date = page.locator('.agenda-day > span')
    await expect(heading).toHaveText('Today')
    await selectUpcomingAgendaDay(page, 1)
    await expect(heading).toHaveText('Tomorrow')
    await selectUpcomingAgendaDay(page, 2)
    const expected = await page.evaluate(() => {
      const d = new Date(); d.setDate(d.getDate() + 2)
      return { weekday: d.toLocaleDateString('en', { weekday: 'long' }), date: d.toLocaleDateString('en', { month: 'short', day: 'numeric' }) }
    })
    await expect(heading).toHaveText(expected.weekday)
    await expect(date).toHaveText(expected.date)
  } finally { await app.close() }
})

test('the compact calendar distinguishes current and selected dates for keyboard and pointer in both themes', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-states-')),
  } })
  try {
    const page = await app.firstWindow()
    await seedAgendaAtNoon(app, page)
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#'))!.setSize(720, 520))
    await expect(page.locator('.workspace')).toHaveClass(/sidebar-collapsed/)
    // Narrowing folds the sidebar first, so Agenda still has its column and stays open.
    await expect(page.locator('#home-agenda-toggle')).toHaveAttribute('aria-expanded', 'true')
    const week = page.locator('.agenda-week')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      for (const id of ['new-note', 'recording-choices']) {
        const control = page.getByTestId(id)
        await expect(control).toBeInViewport()
        await control.click({ trial: true })
      }
      const search = page.getByRole('button', { name: 'Search meetings', exact: true })
      await expect(search).toBeInViewport()
      await expect(search.getByText('Search', { exact: true })).toBeVisible()
      await search.click()
      await expect(page.getByTestId('search-input')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(search).toBeFocused()
      const today = week.locator('[aria-current=date]')
      await today.click()
      await expect(today).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.agenda-day h3')).toHaveText('Today')
      const expected = await page.evaluate(() => ({
        month: new Date().toLocaleDateString('en', { month: 'long', year: 'numeric' }),
        date: new Date().toLocaleDateString('en', { month: 'short', day: 'numeric' }),
      }))
      await expect(page.locator('.agenda-month')).toHaveText(expected.month)
      await expect(page.locator('.agenda-day > span')).toHaveText(expected.date)
      // The current day keeps its highlight when selection moves and the pointer passes over it.
      const fill = (day: typeof week, layer?: '::before' | '::after') =>
        day.locator('b').evaluate((el, pseudo) => getComputedStyle(el, pseudo).backgroundColor, layer)
      const current = await fill(today)
      const other = week.locator('button:not([aria-current=date])').first()
      expect(current).not.toBe(await fill(other))
      const unselected = await fill(other, '::before')
      await other.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await expect(other).toBeFocused()
      await page.keyboard.press('Space')
      await expect(other).toHaveAttribute('aria-pressed', 'true')
      await expect(today).toHaveAttribute('aria-pressed', 'false')
      await expect(week.getByRole('button', { pressed: true })).toHaveCount(1)
      await expect(page.locator('.agenda-day h3')).not.toHaveText('Today')
      expect(await fill(other, '::before')).not.toBe(unselected)
      await today.hover()
      expect(await fill(today)).toBe(current)
      const idle = week.locator('button:not([aria-current=date]):not([aria-pressed=true]):enabled').first()
      const resting = await fill(idle, '::after')
      await idle.hover()
      await expect.poll(() => fill(idle, '::after')).not.toBe(resting)
      expect(await fill(idle, '::before')).toBe(unselected)
      await expect(idle).toHaveAttribute('aria-pressed', 'false')
      await expect(other).toHaveAttribute('aria-pressed', 'true')
      await expect(other).toBeFocused()
      await expect(other).not.toHaveCSS('outline-style', 'none')
      await expect(week.getByRole('button')).toHaveCount(7)
      for (const dir of ['ltr', 'rtl']) {
        await page.evaluate((direction) => document.documentElement.dir = direction, dir)
        for (const day of await week.getByRole('button').all()) {
          await expect(day).toBeInViewport()
          await expect(day).toHaveAccessibleName(/\w+, \w+ \d+/)
          await day.click({ trial: true })
        }
      }
      await page.evaluate(() => document.documentElement.dir = 'ltr')
      await today.focus()
      await page.keyboard.press('Space')
      await expect(today).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('.agenda-day h3')).toHaveText('Today')
    }
  } finally { await app.close() }
})

test('a short agenda can scroll the header and the last event into view', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-width-')) } })
  try {
    const page = await app.firstWindow()
    await seedAgendaAtNoon(app, page)
    // A wide window at 2× zoom: Agenda keeps its column but is too short for its header and events.
    // The default window at 2× (550px) has no room for the column, so Agenda hides there.
    await page.setViewportSize({ width: 900, height: 380 })
    const agenda = page.getByRole('complementary', { name: 'Agenda' })
    await expect(agenda).toHaveCSS('overflow-y', 'auto')
    const event = agenda.getByTestId('event').last()
    await event.scrollIntoViewIfNeeded()
    await expect(event).toBeInViewport()
    await agenda.getByRole('button', { name: 'Today' }).scrollIntoViewIfNeeded()
    await expect(agenda.getByRole('button', { name: 'Today' })).toBeInViewport()
  } finally { await app.close() }
})

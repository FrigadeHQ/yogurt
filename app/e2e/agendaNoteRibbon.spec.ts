import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Agenda marks a saved note without mistaking it for the live meeting', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-ribbon-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const now = new Date(); now.setHours(12, 0, 0, 0)
    await page.clock.setFixedTime(now)
    const events = ['Planning', 'Retro'].map((title, i) => ({ id: `event-${i}`, title, calendar: 'Work',
      start: new Date(+now + (i + 1) * 60 * 60_000).toISOString(), end: new Date(+now + ((i + 1) * 60 + 30) * 60_000).toISOString(), attendees: [] }))
    events.push({ id: 'live', title: 'Current review', calendar: 'Work', start: new Date(+now - 60_000).toISOString(), end: new Date(+now + 30 * 60_000).toISOString(), attendees: [] })
    await app.evaluate((_e, events) => (globalThis as any).__fake__.calendarEvents(events), events)
    await page.reload()
    const row = (title: string) => page.getByTestId('event').filter({ has: page.getByRole('button', { name: title, exact: true }) })
    await expect(row('Current review').getByRole('button')).toHaveCount(1)
    await expect(row('Current review').getByRole('img', { name: 'Has notes' })).toHaveCount(0)
    await expect(row('Planning').getByRole('img', { name: 'Has notes', exact: true })).toHaveCount(0)

    const details = page.getByTestId('event-details-content')
    await row('Planning').getByTestId('event-details').click()
    await details.getByRole('button', { name: 'Prepare note', exact: true }).click()
    await expect(page.getByTestId('note-title')).toHaveText('Planning')
    await page.getByTestId('nav-home').click()
    await expect(row('Planning')).toHaveAttribute('data-has-note', 'true')
    await expect(row('Planning').getByRole('img', { name: 'Has notes', exact: true })).toBeVisible()
    await expect(row('Current review').getByRole('img', { name: 'Has notes' })).toHaveCount(0)
    await expect(row('Retro').getByRole('img', { name: 'Has notes', exact: true })).toHaveCount(0)
    await row('Planning').getByTestId('event-details').click()
    await expect(details.getByRole('button', { name: 'Open note', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(details).toHaveCount(0)
    await row('Current review').getByTestId('event-details').click()
    await expect(details.getByRole('button', { name: 'Take notes', exact: true })).toBeVisible()
  } finally { await app.close() }
})

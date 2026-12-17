import { expect, type ElectronApplication, type Page } from '@playwright/test'

// Anchor both clocks so the upcoming standup stays on Today even just before midnight.
export async function seedAgendaAtNoon(app: ElectronApplication, page: Page) {
  await expect(page.getByTestId('home')).toBeVisible()
  const at = await page.evaluate(() => { const day = new Date(); day.setHours(12, 0, 0, 0); return +day })
  await page.clock.setFixedTime(at)
  await app.evaluate(async (_e, at) => {
    const fake = (globalThis as unknown as { __fake__: { calendarEvents(events: unknown[]): void; advance(ms: number): Promise<void> } }).__fake__
    const start = new Date(at + 5 * 60_000).toISOString()
    const tomorrow = new Date(at)
    tomorrow.setDate(tomorrow.getDate() + 1)
    tomorrow.setHours(10)
    fake.calendarEvents([{
      id: `fake-standup:${start}`, title: 'Team standup', start, end: new Date(at + 35 * 60_000).toISOString(),
      calendar: 'Work', calendarId: 'work', url: 'https://meet.google.com/fak-eeve-ntx',
      attendees: [{ name: 'Ann Lee', email: 'ann@example.com' }, { name: 'Bo Park', email: null }],
    }, {
      id: `fake-review:${tomorrow.toISOString()}`, title: 'Design review', start: tomorrow.toISOString(),
      end: new Date(+tomorrow + 45 * 60_000).toISOString(), calendar: 'Work', calendarId: 'work', attendees: [],
    }])
    await fake.advance(at - Date.now())
  }, at)
  await page.reload()
  await expect(page.getByTestId('home')).toBeVisible()
}

/** Select tomorrow or the following day, including when it falls in the next week. */
export async function selectUpcomingAgendaDay(page: Page, offset: 1 | 2) {
  const label = await page.evaluate((days) => {
    const date = new Date(); date.setDate(date.getDate() + days)
    return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  }, offset)
  const agenda = page.getByRole('complementary', { name: 'Agenda' })
  const day = agenda.getByRole('button', { name: label, exact: true })
  if (!await day.count()) {
    const direction = await agenda.locator('[aria-current=date]').count() ? 'Next day' : 'Previous day'
    for (let step = 0; step < 7 && !await day.count(); step++) {
      await agenda.getByRole('button', { name: direction, exact: true }).click()
    }
  }
  await day.click()
}

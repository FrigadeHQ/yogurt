import { openTrash } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Meeting } from '../src/shared/types'
import { seedAgendaAtNoon, selectUpcomingAgendaDay } from './agendaDate'
import { openStore } from '../src/main/store'

const main = join(import.meta.dirname, '../out/main/index.js')

async function launch(env: Record<string, string> = {}, userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page, userData }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const routeOf = (page: Page) => page.evaluate(() => window.yogurt.nav.current())
const meetingOf = (page: Page, id: string) => page.evaluate((id) => window.yogurt.meetings.get(id), id) as Promise<Meeting>

test('a new short line replaces the Meetings preview without a reload and keeps the full summary in the note', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-gist-'))
  const store = openStore(join(userData, 'yogurt.db'))
  let id: string
  try {
    id = store.createMeeting({ title: 'Release planning', startedAt: Date.now() - 60000, endedAt: Date.now(), state: 'done', attendees: [], app: null, eventId: null }).id
    store.setNotes(id, { mine: 'The site goes live Tuesday; the release draft is due Friday.', enhanced: '## Earlier plan\nThe release date still needs agreement.' })
    store.setGist(id, 'Release date still waiting for agreement')
  } finally { store.close() }
  const { app, page } = await launch({ YOGURT_FAKE_LLM_MS: '0' }, userData)
  try {
    const row = page.getByTestId('past-note').filter({ hasText: 'Release planning' })
    const preview = row.getByTestId('past-note-preview')
    await expect(preview).toHaveText('Release date still waiting for agreement')
    await page.evaluate(id => window.yogurt.notes.writeAgain(id), id)
    await expect(preview).toHaveText('Tuesday launch agreed, release notes draft due Friday')
    await row.locator('.native-meeting-link').click()
    await expect(page.getByTestId('note-enhanced-editor')).toContainText('The site goes live on Tuesday')
    await expect(page.getByTestId('note-enhanced-editor')).not.toContainText('Tuesday launch agreed, release notes draft due Friday')
  } finally { await app.close() }
})

test('the date rail previews the newest titles and jumps to the selected day', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-dates-'))
  const store = openStore(join(userData, 'yogurt.db'))
  try {
    for (let day = 1; day <= 30; day++) {
      const titles = day === 1 ? ['Roadmap', 'Budget', 'Hiring', 'Design', 'Kickoff'] : [`Standup ${day}`]
      titles.forEach((title, i) => {
        const startedAt = new Date(2024, 10, day, 16 - i).getTime()
        const meeting = store.createMeeting({ title, startedAt, endedAt: startedAt + 30 * 60_000, state: 'done', attendees: [], app: null, eventId: null })
        if (title === 'Roadmap') store.setGist(meeting.id, 'Release moved to May')
      })
    }
  } finally { store.close() }
  const { app, page } = await launch({}, userData)
  try {
    const win = await app.browserWindow(page)
    await win.evaluate(w => w.setContentSize(1800, 800))
    await page.mouse.move(0, 0)
    const dates = page.getByRole('navigation', { name: 'Meeting dates' })
    const preview = dates.getByRole('tooltip')
    const busyDay = dates.getByRole('button', { name: /Nov 1, 2024, 5 meetings/ })
    await expect(busyDay).toBeInViewport()
    await expect(preview).toBeHidden()
    await page.locator('.native-library').press('Tab')
    await expect(dates.getByRole('button', { name: /Nov 30, 2024, 1 meeting/ })).toBeFocused()
    await expect(preview).toContainText('Standup 30')
    await busyDay.hover()
    await expect(preview).toHaveText('Fri, Nov 1, 2024 5 meetings Roadmap Budget Hiring Design +1 more', { useInnerText: true })
    await busyDay.click()
    await expect(preview).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Fri, Nov 1, 2024' })).toBeFocused()
    const row = page.getByTestId('past-note').filter({ hasText: 'Roadmap' })
    await expect(row).toBeInViewport()
    await expect(row.getByTestId('past-note-preview')).toHaveText('Release moved to May')
  } finally { await app.close() }
})

// Seed a prepared note without recording from the title bar.
async function prepareCalendarNote(page: Page, title: string) {
  const id = await page.evaluate(async (title) => {
    const at = Date.now()
    const event = (await window.yogurt.calendar.day(at)).events.find(event => event.title === title)
    if (!event) throw new Error(`Missing calendar fixture: ${title}`)
    const result = await window.yogurt.meetings.prepare(event.id, at)
    if (!('id' in result)) throw new Error(`Could not prepare calendar fixture: ${result.error}`)
    return result.id
  }, title)
  await expect.poll(() => routeOf(page)).toBe(`/note/${id}`)
  return id
}

test('meeting rows keep start times when selected and omit durations even for finished recordings', async () => {
  const { app, page, userData } = await launch()
  const db = new DatabaseSync(join(userData, 'yogurt.db'), { timeout: 5000 })
  try {
    await fake(app, 'manyMeetings', 6)
    db.prepare("UPDATE meetings SET duration_ms = ?, ended_at = started_at + ? WHERE title = 'Budget review'").run(32 * 60_000, 2 * 24 * 60 * 60_000)
    db.prepare("UPDATE meetings SET duration_ms = NULL, ended_at = started_at + ? WHERE title = 'Weekly sync'").run(35 * 60_000)
    db.prepare("UPDATE meetings SET duration_ms = 2000 WHERE title = 'Customer call with Acme'").run()
    db.prepare("UPDATE meetings SET state = 'prepared', ended_at = NULL, duration_ms = NULL WHERE title = 'Design crit'").run()
    db.prepare("UPDATE meetings SET state = 'stopped', ended_at = NULL, duration_ms = NULL WHERE title = '1:1 with Maya'").run()
    db.prepare("UPDATE meetings SET state = 'recording', ended_at = NULL, duration_ms = ? WHERE title = 'Hiring loop'").run(44 * 60_000)
    await page.reload()
    const card = (title: string) => page.getByTestId('past-note').filter({ hasText: title })
    const meetings = await page.evaluate(() => window.yogurt.meetings.cards({ limit: 6 }))
    expect(meetings).toHaveLength(6)
    for (const { title, startedAt, state } of meetings) {
      await expect(card(title)).toBeVisible()
      await expect(card(title)).not.toContainText(/\d+ min\b/)
      if (state !== 'recording') {
        const time = new Date(startedAt).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
        await expect(card(title).locator('time')).toHaveText(time)
      }
    }
    await expect(card('Hiring loop')).toContainText('Recording', { useInnerText: true })
    await expect(card('Hiring loop').getByTestId('past-note-preview')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible()
    const budget = card('Budget review')
    await budget.locator('.native-meeting-link').click({ modifiers: ['ControlOrMeta'] })
    await expect(budget.getByTestId('meeting-selected')).toBeVisible()
    await expect(budget.locator('time')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(budget.getByTestId('meeting-selected')).toHaveCount(0)
  } finally { db.close(); await app.close() }
})

test('a prepared calendar note keeps its notes without recording; Start recording reuses it; ⌘K finds its contents', async () => {
  const { app, page } = await launch()
  try {
    await seedAgendaAtNoon(app, page)
    const coming = page.getByTestId('coming-up')
    const standup = coming.getByTestId('event').filter({ hasText: 'Team standup' })
    await expect(standup).toBeVisible()
    await expect(standup.locator('.agenda-people')).toHaveCount(0)
    await selectUpcomingAgendaDay(page, 1)
    await expect(coming.getByTestId('event').filter({ hasText: 'Design review' })).toBeVisible()
    await page.getByRole('button', { name: 'Today', exact: true }).click()
    await expect(standup).toBeVisible()
    await expect(page.getByTestId('past-empty')).toBeVisible()

    await expect(standup).toContainText('Starts in 5 min')
    await expect(standup.getByRole('link')).toHaveCount(0)
    await expect(standup.getByRole('button')).toHaveCount(1)
    await standup.getByTestId('event-details').press('Enter')
    const details = page.getByTestId('event-details-content')
    await expect(details.getByRole('link', { name: 'Join meeting' })).toHaveAttribute('href', 'https://meet.google.com/fak-eeve-ntx')
    await details.getByRole('button', { name: 'Prepare note', exact: true }).press('Enter')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'prepared')
    const id = (await routeOf(page)).slice('/note/'.length)
    await expect(page.locator('#home-agenda-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('rec-mic-chip')).toHaveCount(0)
    await expect(page.getByTestId('pre-call-status')).toHaveCount(0)
    await page.getByTestId('recording-choices').click()
    await page.getByTestId('recording-mic-choice').click()
    const microphones = page.getByTestId('recording-mic-menu')
    await microphones.getByRole('menuitemradio', { name: 'Yeti Stereo Microphone', exact: true }).click()
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.audio.mics())).choice).toBe('fake-yeti')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('recording-choices')).toBeFocused()
    const m = await meetingOf(page, id)
    expect(m).toMatchObject({ title: 'Team standup', state: 'prepared', app: null })
    expect(m.eventId).toContain('fake-standup')
    expect(m.attendees.map((a) => a.name)).toEqual(['Ann Lee', 'Bo Park'])

    await page.getByTestId('note-mine').click({ position: { x: 24, y: 12 } })
    await page.keyboard.type('Check the pricing page with Ann')
    await expect.poll(async () => (await page.evaluate((id) => window.yogurt.notes.get(id), id)).mine, { timeout: 5000 }).toContain('pricing')
    await page.getByTestId('nav-home').click()
    const card = page.getByTestId('past-note').filter({ hasText: 'Team standup' })
    await expect(card).toBeVisible()
    await expect(card.getByTestId('past-note-preview')).toHaveCount(0)
    await expect(card).not.toContainText('Check the pricing page with Ann')
    await expect(standup.getByRole('img', { name: 'Has notes' })).toBeVisible()
    await standup.getByTestId('event-details').click()
    await details.getByRole('button', { name: 'Open note', exact: true }).click()
    expect(await routeOf(page)).toBe(`/note/${id}`)
    expect((await page.evaluate(() => window.yogurt.meetings.cards({ limit: 50 }))).filter((c) => c.state === 'recording')).toEqual([])
    await page.getByTestId('note-transcript-toggle').click()
    await page.getByTestId('note-start').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    expect(await routeOf(page)).toBe(`/note/${id}`)
    await expect(page.getByTestId('note-notes-tab')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('note-mine')).toBeVisible()
    await expect(page.getByTestId('note-mine')).toContainText('Check the pricing page with Ann')
    await expect.poll(async () => (await page.evaluate((id) => window.yogurt.transcript.get(id), id)).length, { timeout: 15_000 }).toBeGreaterThan(0)
    await page.getByTestId('note-stop').click()

    await page.getByTestId('nav-home').click()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect(card).toBeVisible()
    // the two invited, and Cy Dao, whom the fake Zoom call shows too (names from the call join the attendees)
    await expect(card.getByTestId('past-note-attendees')).toHaveText('Ann, Bo, Cy')
    await expect(page.getByTestId('past-day').first()).toContainText('Today')

    await page.keyboard.press('Meta+k')
    const search = page.getByTestId('search')
    await expect(search).toBeVisible()
    await page.keyboard.type('pricing')
    const hit = search.getByTestId('search-result').filter({ hasText: 'Team standup' })
    await expect(hit).toBeVisible()
    await expect(hit.locator('mark').first()).toHaveText(/pricing/i)
    await hit.click()
    await expect(search).toHaveCount(0)
    await expect(page.getByTestId('note-title')).toHaveText('Team standup')
    expect(await routeOf(page)).toBe(`/note/${id}`)
    await page.getByTestId('note-attendees').click()
    for (const name of ['Ann Lee', 'Bo Park', 'Cy Dao']) await expect(page.getByTestId('people-list')).toContainText(name)
  } finally { await app.close() }
})

test('agenda opens details on demand and the title bar records the current event', async () => {
  const { app, page } = await launch()
  try {
    // Keep past/current/upcoming fixture rows on one day even when CI runs at midnight.
    const now = await page.evaluate(() => { const day = new Date(); day.setHours(12, 0, 0, 0); return +day })
    await page.clock.setFixedTime(now)
    await app.evaluate(async (_e, at) => {
      await (globalThis as unknown as { __fake__: { advance(ms: number): Promise<void> } }).__fake__.advance(at - Date.now())
    }, now)
    await fake(app, 'calendarEvents', [
      { id: 'past', title: 'Earlier meeting', start: new Date(now - 600000).toISOString(), end: new Date(now - 300000).toISOString(), attendees: [] },
      { id: 'live', title: 'Current meeting', start: new Date(now - 60000).toISOString(), end: new Date(now + 300000).toISOString(), attendees: [] },
      { id: 'next', title: 'Later meeting', start: new Date(now + 600000).toISOString(), end: new Date(now + 900000).toISOString(), attendees: [] },
    ])
    await page.reload()
    const event = (title: string) => page.getByTestId('event').filter({ hasText: title })
    const details = page.getByTestId('event-details-content')
    await expect(page.getByTestId('event')).toHaveCount(3)
    await expect(details).toHaveCount(0)
    const events = page.getByTestId('event')
    await expect(event('Later meeting')).toContainText('Starts in 10 min')
    await expect(events.getByRole('button', { name: /^(Prepare note|Open note|Take notes)$/ })).toHaveCount(0)
    await expect(events.getByRole('link', { name: 'Join meeting' })).toHaveCount(0)
    await expect(page.getByTestId('new-note')).toHaveText('Take notes · Current meeting')
    await event('Earlier meeting').getByTestId('event-details').click()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect(details.getByRole('heading')).toHaveText('Earlier meeting')
    await expect(details.getByTestId('event-open')).toHaveText('Prepare note')
    await expect(details.getByTestId('event-open')).toBeVisible()
    expect(await page.evaluate(() => window.yogurt.meetings.cards({ limit: 50 }))).toEqual([])
    await details.getByRole('button', { name: 'Close', exact: true }).click()

    const earlier = await prepareCalendarNote(page, 'Earlier meeting')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'prepared')
    await page.getByTestId('nav-home').click()
    await event('Earlier meeting').getByTestId('event-details').focus()
    await page.keyboard.press('Enter')
    await details.getByRole('button', { name: 'Open note', exact: true }).click()
    expect(await routeOf(page)).toBe(`/note/${earlier}`)
    const current = await prepareCalendarNote(page, 'Current meeting')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'prepared')
    await page.getByTestId('nav-home').click()
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    expect(await routeOf(page)).toBe(`/note/${current}`)
    await page.getByTestId('nav-home').click()
    await expect(event('Current meeting').getByRole('img', { name: 'Recording', exact: true })).toBeVisible()
    await expect(events.getByRole('button', { name: 'Take notes', exact: true })).toHaveCount(0)
    await event('Current meeting').getByTestId('event-details').click()
    await details.getByRole('button', { name: 'Open note', exact: true }).click()
    expect(await routeOf(page)).toBe(`/note/${current}`)
    await page.getByTestId('note-stop').click()
    await page.getByTestId('nav-home').click()
    await expect(event('Current meeting')).toBeVisible()
    await expect(events.getByRole('button', { name: 'Take notes', exact: true })).toHaveCount(0)
  } finally { await app.close() }
})

test('Record starts an unattached recording only on click, with New note in the dropdown', async () => {
  const { app, page } = await launch()
  try {
    expect(await fake<{ route: string }>(app, 'main')).toMatchObject({ route: '' })
    // Record stays in the header for both populated and empty libraries.
    await fake(app, 'manyMeetings', 1)
    await page.reload()
    await expect(page.getByTestId('new-note')).toBeVisible()
    await expect(page.getByTestId('new-note')).toHaveText('Record')
    await expect(page.getByTestId('home').getByRole('button', { name: 'New note', exact: true })).toHaveCount(0)
    await page.getByTestId('recording-choices').click()
    await expect(page.getByTestId('recording-new-note')).toBeVisible()
    await expect(page.getByTestId('recording-new-note')).toContainText('New note')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('recording-new-note')).toHaveCount(0)
    const before = await page.evaluate(() => window.yogurt.meetings.cards({ limit: 50 }))
    expect(before.filter((c) => c.state === 'recording')).toEqual([])
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    const m = await meetingOf(page, (await routeOf(page)).slice('/note/'.length))
    expect(m).toMatchObject({ eventId: null, attendees: [], state: 'recording' })
    // while it records, home says so and takes you back to it
    await page.getByTestId('nav-home').click()
    await expect(page.getByTestId('recording-return')).toBeVisible()
    await expect(page.getByTestId('new-note')).toHaveCount(0)
    await page.getByTestId('recording-return').click()
    await expect(page.getByTestId('note')).toBeVisible()
  } finally { await app.close() }
})

test('no meetings yet: plain words and one button', async () => {
  const { app, page } = await launch()
  try {
    const empty = page.getByTestId('past-empty')
    await expect(empty).toBeVisible()
    await expect(empty.getByRole('button')).toHaveCount(1)
    await expect(page.getByTestId('new-note')).toBeVisible()
    await empty.getByRole('button', { name: 'Record', exact: true }).click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  } finally { await app.close() }
})

for (const state of ['default', 'live', 'resume'] as const) test(`Home keeps the ${state} recording label when Agenda closes`, async ({}, testInfo) => {
  const { app, page } = await launch()
  try {
    const title = 'Quarterly planning with the customer success and product teams'
    const now = await page.evaluate(() => new Date().setHours(12, 0, 0, 0))
    await page.clock.setFixedTime(now)
    await fake(app, 'manyMeetings', { n: 6, clean: true })
    await fake(app, 'calendarEvents', [{
      id: 'planning', title, start: new Date(now + (state === 'default' ? 5 : -5) * 60_000).toISOString(),
      end: new Date(now + 30 * 60_000).toISOString(), attendees: [],
    }])
    if (state === 'resume') await page.evaluate(async at => {
      const [meeting] = await window.yogurt.meetings.cards({ limit: 1 })
      await window.yogurt.meetings.linkEvent(meeting.id, 'planning', at)
    }, now)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.reload()
    await expect(page.getByTestId('past-note')).toHaveCount(6)
    await expect(page.getByTestId('event').filter({ hasText: title })).toBeVisible()
    const button = page.getByTestId('new-note')
    const expected = state === 'live' ? `Take notes · ${title}` : state === 'resume' ? 'Resume recording' : 'Record'
    for (const agenda of ['open', 'hidden'] as const) {
      if (agenda === 'hidden') {
        await page.getByRole('button', { name: 'Hide Agenda' }).click()
        await page.mouse.move(720, 40)
        await expect(page.getByRole('complementary', { name: 'Agenda' })).toBeHidden()
      }
      await expect(button).toHaveText(expected)
      await expect(button).toHaveAccessibleName(expected)
      await expect(button).toHaveAttribute('title', expected)
      if (state === 'live') expect(await button.locator('.recording-label-text:not(.recording-label-leaving)').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
        await page.screenshot({ path: testInfo.outputPath(`home-record-${state}-agenda-${agenda}-${theme}.png`) })
      }
    }
  } finally { await app.close() }
})

test('Home remembers a hidden Agenda after relaunch and keeps the recording menu available', async () => {
  const env = { YOGURT_FAKE_CALENDAR: 'notDetermined' }
  const first = await launch(env)
  try {
    await expect(first.page.getByTestId('calendar-off')).toBeVisible()
    const list = first.page.locator('.native-home .native-library')
    const width = await list.evaluate(el => el.clientWidth)
    await first.page.getByRole('button', { name: 'Hide Agenda' }).click()
    await expect(first.page.getByRole('complementary', { name: 'Agenda' })).toHaveCount(0)
    await expect.poll(() => list.evaluate(el => el.clientWidth)).toBeGreaterThan(width)
  } finally { await first.app.close() }
  const { app, page } = await launch(env, first.userData)
  try {
    const toggle = page.locator('#home-agenda-toggle')
    await expect(toggle).toHaveAccessibleName('Show Agenda')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const record = page.locator('#workspace-actions').getByTestId('new-note')
    await expect(record).toHaveAccessibleName('Record')
    await expect(record.locator('.recording-label')).toHaveText('Record')
    await expect(record).toHaveAttribute('title', 'Record')
    await page.getByTestId('recording-choices').click()
    await expect(page.getByTestId('recording-unattached')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await toggle.click()
    const connect = page.getByTestId('calendar-off').getByRole('button')
    await expect(connect).toBeVisible()
    await connect.focus()
    const mac = await page.evaluate(() => window.yogurt.os === 'darwin')
    await expect(toggle).toHaveAttribute('aria-keyshortcuts', mac ? 'Control+Meta+A' : 'Control+Shift+A')
    await page.keyboard.press(mac ? 'Control+Meta+a' : 'Control+Shift+a')
    await expect(toggle).toBeFocused()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('calendar-off')).toHaveCount(0)

    // At the minimum width an explicit Agenda reopen temporarily yields the left sidebar.
    const win = await app.browserWindow(page)
    await win.evaluate(w => w.setContentSize(720, 650))
    const expand = page.getByTestId('sidebar-expand')
    await expect(expand).toBeVisible()
    await expand.click()
    const list = page.locator('.native-home .native-library')
    const width = await list.evaluate(el => el.clientWidth)
    await toggle.click()
    const agenda = page.getByRole('complementary', { name: 'Agenda' })
    await expect(agenda).toBeVisible()
    await expect(page.getByTestId('workspace')).toHaveClass(/sidebar-collapsed/)
    const left = (await list.boundingBox())!, right = (await agenda.boundingBox())!
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width)
    expect(right.y).toBe(0)
    expect(right.width).toBeCloseTo(269, 0)
    expect(left.width).toBeLessThan(width)
    await toggle.click()
    await expect.poll(() => list.evaluate(el => el.clientWidth)).toBe(width)
    await expect(page.getByTestId('workspace')).not.toHaveClass(/sidebar-collapsed/)
  } finally { await app.close() }
})

test('Meetings and notes remember their Agenda choices independently', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', { n: 1, clean: true })
    await page.reload()
    const agenda = page.getByRole('complementary', { name: 'Agenda' })
    const meeting = page.getByTestId('past-note').filter({ hasText: 'Budget review' })
    await expect(agenda).toBeVisible()
    await meeting.click()
    await expect(page.getByTestId('note-title')).toHaveText('Budget review')
    await expect(agenda).toBeHidden()
    await page.getByTestId('nav-home').click()
    await expect(agenda).toBeVisible()
    await page.getByRole('button', { name: 'Hide Agenda' }).press('Enter')
    await expect(agenda).toBeHidden()
    await meeting.click()
    await expect(page.getByTestId('note-title')).toHaveText('Budget review')
    await page.getByRole('button', { name: 'Show Agenda' }).press('Enter')
    await expect(agenda).toBeVisible()
    await page.getByTestId('nav-home').click()
    await expect(meeting).toBeVisible()
    await expect(agenda).toBeHidden()
    await page.reload()
    await expect(meeting).toBeVisible()
    await expect(agenda).toBeHidden()
    await meeting.click()
    await expect(page.getByTestId('note-title')).toHaveText('Budget review')
    await expect(agenda).toBeVisible()
  } finally { await app.close() }
})

test('the Meetings title, first row and search stay available when the sidebar peeks', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', { n: 2, clean: true })
    await page.reload()
    const title = page.getByRole('heading', { name: 'Meetings', exact: true })
    const row = page.getByTestId('past-note').first()
    const search = page.getByRole('button', { name: 'Search meetings', exact: true })
    const sidebarSearch = page.getByTestId('search-open')
    const mac = await page.evaluate(() => window.yogurt.os === 'darwin')
    const workspace = page.getByTestId('workspace')
    const checkList = async () => {
      await expect(title).toBeInViewport()
      await expect(row).toBeInViewport()
      await expect(row).toContainText('Budget review')
    }
    await expect(row).toBeVisible()
    await expect(page.locator('.library-load')).toHaveAttribute('data-loading-phase', 'ready')

    // Pinning changes the list width and can move search between the sidebar and the heading.
    for (const [colorScheme, width] of [['light', 1440], ['dark', 1170], ['dark', 900]] as const) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' })
      await expect(search).toBeHidden()
      await expect(sidebarSearch).toBeVisible()
      const height = await sidebarSearch.evaluate(el => getComputedStyle(el).height)
      await checkList()
      await page.getByTestId('sidebar-collapse').press('Enter')
      await expect(search.getByText('Search', { exact: true })).toBeVisible()
      await expect(search).toHaveAttribute('aria-label', 'Search meetings')
      await expect(search).toHaveAttribute('aria-keyshortcuts', mac ? 'Meta+K' : 'Control+K')
      await expect(search.getByText(mac ? '⌘K' : 'Ctrl+K', { exact: true })).toBeVisible()
      await expect(search).toHaveCSS('height', height)
      await checkList()

      await page.mouse.move(2, 200)
      await expect(workspace).toHaveAttribute('data-peeking', 'true')
      await expect(search).toBeVisible()
      await checkList()
      await sidebarSearch.hover()
      await page.mouse.move(720, 200)
      await expect(workspace).toHaveAttribute('data-peeking', 'false')
      await expect(search).toBeVisible()
      await checkList()

      await page.getByTestId('sidebar-expand').press('Enter')
      await expect(search).toBeHidden()
      await expect(sidebarSearch).toBeVisible()
      await checkList()
    }
  } finally { await app.close() }
})

function libraryBoxes(el: Element) {
  const list = el.closest<HTMLElement>('.native-library')!
  const centre = list.getBoundingClientRect().left + list.clientLeft + list.clientWidth / 2
  return [list.firstElementChild!, el].map(item => {
    const { left, width } = item.getBoundingClientRect()
    return { width, offset: left + width / 2 - centre }
  })
}

test('Meetings stays centred as panels toggle and long rows leave room for folder labels', async () => {
  const { app, page } = await launch()
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await fake(app, 'manyMeetings', { n: 1, clean: true })
    await page.evaluate(async () => {
      const [{ id }] = await window.yogurt.meetings.cards({ limit: 1 })
      await window.yogurt.meetings.rename(id, 'Quarterly planning with the customer onboarding and account management teams '.repeat(2))
      const names = ['Nate', 'Alexandra', 'Christopher', 'Lily', 'Maya', 'Lee']
      await window.yogurt.meetings.setAttendees(id, names.map(name => ({ name, email: null })))
      await window.yogurt.notes.setEnhanced(id, 'The team agreed to review the rollout plan with each customer next week. '.repeat(4), 1)
      for (const name of ['Sales', 'Customers', 'Planning']) {
        const folder = await window.yogurt.folders.create(name)
        if (!folder) throw new Error('Could not create fixture folder')
        await window.yogurt.folders.add(folder.id, id)
      }
    })
    await page.reload()
    const row = page.getByTestId('past-note')
    await expect(row.getByTestId('past-note-folder')).toHaveText(['Customers', 'Planning'])
    await expect(row.getByTestId('folder-more')).toHaveText('+1')
    await expect(row.getByTestId('past-note-preview')).toBeVisible()
    const check = async (sidebar: boolean, agenda: boolean) => {
      await expect(page.getByTestId(sidebar ? 'sidebar-collapse' : 'sidebar-expand')).toBeVisible()
      await expect(page.locator('#home-agenda-toggle')).toHaveAttribute('aria-expanded', String(agenda))
      for (const box of await page.getByTestId('past-day').evaluate(libraryBoxes)) {
        expect(Math.abs(box.offset)).toBeLessThan(1)
        if (!sidebar && !agenda) expect(box.width).toBe(1080)
      }
      const { text, preview, chip } = await row.evaluate(el => {
        const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
        return { text: rect('.meeting-content').right, preview: rect('.meeting-excerpt').right, chip: rect('.meeting-folders .meeting-folder-pill').left }
      })
      expect(preview).toBeLessThanOrEqual(text)
      expect(chip - Math.max(text, preview)).toBeGreaterThanOrEqual(10)
      await expect(row.getByTestId('folder-more')).toBeInViewport({ ratio: 1 })
    }
    await check(true, true)
    await page.getByRole('button', { name: 'Hide Agenda' }).press('Enter')
    await check(true, false)
    await page.getByTestId('sidebar-collapse').press('Enter')
    await check(false, false)
    await page.getByRole('button', { name: 'Show Agenda' }).press('Enter')
    await check(false, true)
  } finally { await app.close() }
})

test('wide folder and Trash pages centre their headings and empty states on the same measure', async () => {
  const { app, page } = await launch()
  try {
    await page.setViewportSize({ width: 2560, height: 760 })
    await page.evaluate(() => window.yogurt.folders.create('Planning'))
    for (const empty of ['folder-empty', 'trash-none'] as const) {
      if (empty === 'trash-none') await openTrash(page)
      else await page.getByTestId('sidebar-folder-open').filter({ hasText: 'Planning' }).click()
      const state = page.getByTestId(empty)
      await expect(state).toBeVisible()
      const boxes = await state.evaluate(libraryBoxes)
      for (const box of boxes) {
        expect(box.width).toBe(1080)
        expect(Math.abs(box.offset)).toBeLessThan(1)
      }
    }
  } finally { await app.close() }
})

test('calendar not asked yet: one button asks, then the meetings show', async () => {
  const { app, page } = await launch({ YOGURT_FAKE_CALENDAR: 'notDetermined' })
  try {
    await seedAgendaAtNoon(app, page)
    const off = page.getByTestId('calendar-off')
    await expect(off).toBeVisible()
    await expect(off.getByRole('button')).toHaveCount(1)
    await off.getByRole('button').click()
    await expect(page.getByTestId('coming-up').getByTestId('event').filter({ hasText: 'Team standup' })).toBeVisible()
  } finally { await app.close() }
})

test('calendar access turned off: the one button opens the Mac settings', async () => {
  const { app, page } = await launch({ YOGURT_FAKE_CALENDAR: 'denied' })
  try {
    const off = page.getByTestId('calendar-off')
    await expect(off).toBeVisible()
    await page.getByRole('button', { name: 'Hide Agenda' }).click()
    await page.getByRole('button', { name: 'Show Agenda' }).click()
    await expect(off.getByRole('button')).toHaveAccessibleName('Open System Settings')
    await expect(off.getByRole('button')).toHaveCount(1)
    await off.getByRole('button').click()
    await expect.poll(async () => (await fake<{ settingsOpened: number }>(app, 'main')).settingsOpened).toBe(1)
  } finally { await app.close() }
})

for (const theme of ['light', 'dark'] as const) {
  test(`Go to date lands on the nearest meeting day and returns to the top for a future date in ${theme}`, async () => {
    const { app, page, userData } = await launch()
    const db = new DatabaseSync(join(userData, 'yogurt.db'), { timeout: 5000 })
    try {
      await fake(app, 'manyMeetings', { n: 100, clean: true })
      const rows = db.prepare('SELECT id FROM meetings ORDER BY started_at DESC').all()
      const date = (offset: number) => new Date(2024, 10, 11 + offset, 12)
      const stamp = db.prepare('UPDATE meetings SET started_at = ?, ended_at = ? WHERE id = ?')
      const today = new Date(2026, 10, 24, 12)
      await page.clock.setFixedTime(today)
      // Nov 12 is a tie. Skipping Nov 9 makes Nov 11 the closest day to Nov 10.
      rows.forEach(({ id }, i) => {
        const at = theme === 'light' && i < 3 ? today.getTime() - i * 60_000 : date(i === 61 ? -4 : 2 * (60 - i)).getTime()
        stamp.run(at, at + 30 * 60_000, id)
      })
      await page.evaluate(theme => window.yogurt.settings.setTheme(theme), theme)
      await page.reload()
      await page.emulateMedia({ colorScheme: theme, reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference' })
      await expect(page.getByTestId('past-note').first()).toBeVisible()
      const library = page.locator('.native-home .native-library')
      const heading = library.locator(`[data-row-heading="${date(0).toDateString()}"]`)
      await expect(heading).not.toBeInViewport()
      await page.getByRole('button', { name: 'Hide Agenda' }).click()
      if (theme === 'dark') await openTrash(page)

      const jump = async (query: string) => {
        await page.keyboard.press('Meta+k')
        await page.getByTestId('search-input').fill(query)
        await expect(page.getByTestId('command-agenda-date')).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('Enter')
        await expect(page.getByTestId('search')).toHaveCount(0)
      }
      await jump('November 12, 2024')
      await expect(heading).toBeFocused()
      // The first readable day starts below the sticky month.
      await expect.poll(() => heading.evaluate(el => {
        const pane = el.closest<HTMLElement>('.native-library')!
        return Math.abs(el.getBoundingClientRect().top - pane.getBoundingClientRect().top - parseFloat(getComputedStyle(pane).scrollPaddingTop))
      })).toBeLessThan(1)
      expect(await library.evaluate(el => el.scrollTop / el.clientHeight)).toBeGreaterThan(2)
      await expect(library.getByTestId('past-note').locator(`[data-meeting-id="${rows[60].id}"]`)).toBeInViewport({ ratio: 1 })
      await expect(library.getByText(/^No meetings on /)).toHaveCount(0)
      const agenda = page.getByRole('complementary', { name: 'Agenda' })
      await expect(agenda.getByRole('button', { name: 'Tuesday, November 12', exact: true })).toHaveAttribute('aria-pressed', 'true')

      await jump('November 10, 2024')
      await expect(heading).toBeFocused()
      await expect(agenda.getByRole('button', { name: 'Sunday, November 10', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await jump('November 11, 2023')
      const oldest = date(2 * (61 - rows.length)).toDateString()
      await expect(library.locator(`[data-row-heading="${oldest}"]`)).toBeFocused()
      await expect.poll(() => library.evaluate(el => Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop))).toBeLessThan(1)
      await expect(library.getByText(/^No meetings on /)).toHaveCount(0)

      await jump('December 12')
      await expect(agenda.getByRole('button', { name: 'Saturday, December 12', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => library.evaluate(el => el.scrollTop)).toBe(0)
      await expect(library.getByRole('heading', { name: 'Meetings', exact: true })).toBeFocused()

      await library.focus()
      await jump('December 13')
      await expect(agenda.getByRole('button', { name: 'Sunday, December 13', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(library).toBeFocused()
      expect(await library.evaluate(el => el.scrollTop)).toBe(0)
    } finally { db.close(); await app.close() }
  })
}

test('a list read that lands before the scroll event keeps the place Go to date moved to', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', { n: 60, clean: true })
    await page.reload()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.getByTestId('past-note').first()).toBeVisible()
    const library = page.locator('.native-home .native-library')
    await library.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect.poll(() => library.evaluate(el => el.scrollTop)).toBeGreaterThan(1000)
    // Hold back the list's scroll events, so the next read of the list comes first, as it can on a busy machine.
    await page.evaluate(() => document.addEventListener('scroll', e => { if ((window as unknown as { held?: boolean }).held) e.stopImmediatePropagation() }, true))
    await page.evaluate(() => { (window as unknown as { held?: boolean }).held = true })
    await page.keyboard.press('Meta+k')
    await page.getByTestId('search-input').fill('December 12, 2099')
    await expect(page.getByTestId('command-agenda-date')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('search')).toHaveCount(0)
    expect(await library.evaluate(el => el.scrollTop)).toBe(0)
    // short lines are still being written, and each one makes the list read itself again; a read asked for after the
    // list's own is answered after it
    await page.evaluate(async () => {
      await new Promise<void>(resolve => { const off = window.yogurt.meetings.onChange(() => { off(); resolve() }) })
      await window.yogurt.meetings.cards({ limit: 1 })
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    await page.evaluate(() => { (window as unknown as { held?: boolean }).held = false })
    expect(await library.evaluate(el => el.scrollTop)).toBe(0)
    await expect(library.getByRole('heading', { name: 'Meetings', exact: true })).toBeFocused()
  } finally { await app.close() }
})

test('500 past meetings open quickly and scroll by day to the oldest meeting and back', async () => {
  // Short lines are written for the meetings meanwhile, and each one makes the list read itself again. At the stand-in's
  // usual speed that is twice a second, and on a busy machine no read finishes before the next; a real model takes seconds.
  const { app, page, userData } = await launch({ YOGURT_FAKE_LLM_MS: '1000' })
  const db = new DatabaseSync(join(userData, 'yogurt.db'), { timeout: 5000 })
  try {
    await fake(app, 'manyMeetings', 500)
    // Titles repeat. Identify each meeting by its day and ID, even far from the initial view.
    const rows = db.prepare('SELECT id, started_at, title FROM meetings ORDER BY started_at DESC').all()
    const library = page.locator('.native-home .native-library')
    const expectMeeting = async (index: number) => {
      const { id, started_at, title } = rows[index]
      const day = new Date(Number(started_at)).toDateString()
      const group = library.locator('.native-meeting-day').filter({ has: page.locator(`[data-row-heading="${day}"]`) })
      const meeting = group.getByTestId('past-note').locator(`[data-meeting-id="${id}"]`)
      await expect(meeting).toBeInViewport({ ratio: 1 })
      await expect(meeting).toContainText(String(title))
    }
    await page.reload()
    const t0 = Date.now()
    await expect(page.getByTestId('past-note').first()).toBeVisible()
    expect(Date.now() - t0).toBeLessThan(1500)
    await expectMeeting(0)
    await library.evaluate(el => el.scrollTop = (el.scrollHeight - el.clientHeight) / 2)
    await expectMeeting(250)
    await library.evaluate(el => el.scrollTop = el.scrollHeight)
    await expectMeeting(499)
    await library.evaluate(el => el.scrollTop = 0)
    await expectMeeting(0)
  } finally { db.close(); await app.close() }
})

test('search: from any screen, as you type, arrows and Enter, Esc closes; a slow older answer never replaces a newer one', async () => {
  const { app, page } = await launch({ YOGURT_FAKE_SEARCH_SLOW: '1' })
  try {
    await fake(app, 'manyMeetings', 40)
    await page.reload()
    await expect(page.getByTestId('past-note').first()).toBeVisible()
    // from a note too
    await page.getByTestId('past-note').first().click()
    await expect(page.getByTestId('note')).toBeVisible()
    await page.keyboard.press('Meta+k')
    const search = page.getByTestId('search')
    await expect(search).toBeVisible()
    // nothing typed: the latest notes
    await expect(search.getByTestId('search-result').first()).toBeVisible()
    // a short query answers slowly (fake), a longer one fast: the newer one must stay
    await page.keyboard.type('cust')
    await page.waitForTimeout(200)
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('budget')
    await expect(search.getByTestId('search-result').first()).toContainText('Budget')
    await page.waitForTimeout(1200)
    const results = search.getByTestId('search-result')
    for (const r of await results.all()) await expect(r.locator('mark').first()).toHaveText(/budget/i)
    await page.keyboard.press('ArrowDown')
    await expect(results.nth(1)).toHaveAttribute('aria-selected', 'true')
    const title = (await results.nth(1).getByTestId('search-result-title').textContent())!
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('note-title')).toHaveText(title)
    await page.keyboard.press('Meta+k')
    await expect(search).toBeVisible()
    // longer than the fake's slow queries: short lines are still being written for the 40 meetings, and each one
    // starts the search again, so a query that takes a second would not settle until they are all done
    await page.keyboard.type('zzqxv')
    await expect(search.getByTestId('search-result')).toHaveCount(0)
    await expect(search.getByTestId('search-primary-hint')).toHaveText('↵Search')
    await page.keyboard.press('Escape')
    await expect(search).toHaveCount(0)
  } finally { await app.close() }
})

test('markup stays plain text in summary previews and matching personal note snippets', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', 3)
    await page.evaluate(async () => {
      const [budget] = await window.yogurt.meetings.cards({ limit: 1 })
      await window.yogurt.notes.setEnhanced(budget.id, 'Summary <img src=x onerror="window.pwned=true">', 1)
    })
    await page.reload()
    const rows = page.getByTestId('past-note')
    const preview = rows.filter({ hasText: 'Budget review' }).getByTestId('past-note-preview')
    await expect(preview).toContainText('Summary <img')
    await expect(preview.locator('img')).toHaveCount(0)
    const weekly = rows.filter({ hasText: 'Weekly sync' })
    await expect(weekly).toBeVisible()
    await expect(weekly.getByTestId('past-note-preview')).toHaveCount(0)
    await page.keyboard.press('Meta+k')
    await expect(page.getByTestId('search')).toBeVisible()
    await page.keyboard.type('script')
    const hit = page.getByTestId('search-result').filter({ hasText: 'Weekly sync' })
    await expect(hit).toContainText('<img')
    await expect(hit.locator('img')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { pwned?: boolean }).pwned)).toBeUndefined()
  } finally { await app.close() }
})

test('search gives focus back to where it was, keeps keys inside, and only ⌘K opens it', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', 5)
    await page.reload()
    await page.getByTestId('past-note').first().click()
    const editor = page.getByTestId('note-enhanced-editor').or(page.getByTestId('note-mine')).filter({ visible: true })
    await editor.click()
    await page.keyboard.press('Meta+k')
    const search = page.getByTestId('search')
    await expect(search).toBeVisible()
    // a click on the panel's padding, then Tab: the keys still reach the search
    await search.click({ position: { x: 4, y: 4 } })
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('search-shortcuts')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('search-input')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(search).toHaveCount(0)
    expect(await editor.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    // Control+K is not the shortcut on a Mac
    await page.keyboard.press('Control+k')
    await page.waitForTimeout(200)
    await expect(search).toHaveCount(0)
  } finally { await app.close() }
})

test('Enter right after typing opens the note that matches, not a result from before', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', 12)
    await page.reload()
    await page.getByTestId('search-open').click()
    await expect(page.getByTestId('search-result').first()).toBeVisible()
    await page.keyboard.type('roadmap')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('note-title')).toHaveText('Roadmap planning')
  } finally { await app.close() }
})

test('Enter still opens the match when the library changes while its search is running', async () => {
  const { app, page } = await launch({ YOGURT_FAKE_SEARCH_SLOW: '1' })
  try {
    await fake(app, 'manyMeetings', 12)
    await page.reload()
    await page.evaluate(() => { const w = window as unknown as { changedAt: number }; w.changedAt = performance.now(); window.yogurt.meetings.onChange(() => { w.changedAt = performance.now() }) })
    await page.getByTestId('search-open').click()
    await expect(page.getByTestId('search-result').first()).toBeVisible()
    await page.keyboard.type('roadmap')
    await expect(page.getByTestId('search-result').first()).toContainText('Roadmap planning')
    // short lines are written for each meeting after a reload, and each one changes the library: wait for the last
    await expect.poll(() => page.evaluate(() => performance.now() - (window as unknown as { changedAt: number }).changedAt), { timeout: 15_000 }).toBeGreaterThan(1500)
    // short queries answer after a second (fake); a change meanwhile reloads people and searches again
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await page.evaluate(async () => {
      const [newest] = await window.yogurt.meetings.cards({ limit: 1 })
      await window.yogurt.meetings.rename(newest.id, 'Renamed meanwhile')
    })
    await expect(page.getByTestId('note-title')).toHaveText('Roadmap planning')
  } finally { await app.close() }
})

test('day names move on at midnight without a reload', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', 2)
    await page.clock.install({ time: Date.now() })
    await page.reload()
    const first = page.getByTestId('past-day').first()
    await expect(first).toBeVisible()
    const was = await first.textContent()
    const midnight = new Date(); midnight.setHours(24, 1, 0, 0)
    await page.clock.fastForward(midnight.getTime() - Date.now())
    await expect(first).not.toHaveText(was!)
  } finally { await app.close() }
})

test('starting an event gone from the calendar says so plainly, and records nothing', async () => {
  const { app, page } = await launch()
  try {
    const now = Date.now()
    await fake(app, 'calendarEvents', [{ id: 'vanishing', title: 'Current meeting', start: new Date(now - 60000).toISOString(), end: new Date(now + 300000).toISOString(), attendees: [] }])
    await page.reload()
    await expect(page.getByTestId('new-note')).toHaveText('Take notes · Current meeting')
    // Remove it after the click reaches main, so calendar refresh cannot turn this into an unattached action.
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
      const start = handlers.get('meetings:start')!
      ipcMain.removeHandler('meetings:start')
      ipcMain.handle('meetings:start', (...args) => {
        (globalThis as unknown as { __fake__: { calendarEvents(events: unknown[]): void } }).__fake__.calendarEvents([])
        return start(...args)
      })
    })
    await page.getByTestId('new-note').click()
    await expect(page.getByTestId('start-recording-message')).toHaveText('That meeting is no longer on your calendar.')
    await expect(page.getByTestId('home')).toBeVisible()
    expect((await page.evaluate(() => window.yogurt.meetings.cards({ limit: 5 }))).length).toBe(0)
    // the list catches up with the calendar
    await expect(page.getByTestId('event')).toHaveCount(0)
  } finally { await app.close() }
})

test('a calendar that cannot be read says so, with Try again', async () => {
  const { app, page } = await launch({ YOGURT_FAKE_CALENDAR: 'error' })
  try {
    const off = page.getByTestId('calendar-error')
    await expect(off).toBeVisible()
    await expect(off.getByRole('button')).toHaveText('Try again')
    await expect(page.getByTestId('calendar-off')).toHaveCount(0)
    await fake(app, 'calendarStatus', 'granted')
    await off.getByRole('button').click()
    await expect(page.getByTestId('event').first()).toBeVisible()
  } finally { await app.close() }
})


test('workspace navigation stays usable with the sidebar closed; nothing in it is marked as not built yet', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', 4)
    await page.reload()
    await page.getByTestId('sidebar-collapse').click()
    await page.keyboard.press('Meta+k')
    await expect(page.getByTestId('search')).toBeVisible()
    await page.getByTestId('search-input').fill('')
    await expect(page.getByTestId('search-result').first()).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('note')).toBeVisible()
    await page.getByTestId('nav-back').click()
    await expect(page.getByTestId('home')).toBeVisible()
    await page.getByTestId('sidebar-expand').click()
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await expect(page.getByTestId('chat-page')).toBeVisible()
    await openTrash(page)
    await expect(page.getByTestId('trash-page')).toContainText('The Trash is empty')
    await expect(page.getByText('Planned', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'All meetings', exact: true })).toHaveCount(0)
    await page.getByTestId('nav-home').click()
    await expect(page.getByTestId('past-note')).toHaveCount(4)
    await expect(page.getByRole('complementary', { name: 'Agenda' })).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Agenda' })).toBeVisible()
  } finally { await app.close() }
})

test('unlinking a prepared calendar note keeps the edited title, people and notes', async () => {
  const { app, page } = await launch()
  try {
    await seedAgendaAtNoon(app, page)
    const id = await prepareCalendarNote(page, 'Team standup')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'prepared')
    await page.evaluate(async (id) => {
      await window.yogurt.meetings.rename(id, 'Our planning agenda')
      await window.yogurt.meetings.setAttendees(id, [{ name: 'Maya Chen', email: 'maya@example.com' }])
    }, id)
    await page.getByTestId('note-mine').click({ position: { x: 24, y: 12 } })
    await page.keyboard.type('Keep the release date and launch checklist.')
    await expect.poll(async () => (await page.evaluate((id) => window.yogurt.notes.get(id), id)).mine).toContain('launch checklist')
    await page.getByTestId('note-date').click()
    await page.getByTestId('note-date-events-toggle').click()
    await page.getByTestId('note-date-unlink').click()
    await expect.poll(async () => (await meetingOf(page, id)).eventId).toBeNull()
    expect(await meetingOf(page, id)).toMatchObject({ title: 'Our planning agenda', state: 'prepared', attendees: [{ name: 'Maya Chen', email: 'maya@example.com' }] })
    await expect(page.getByTestId('note-mine')).toContainText('launch checklist')
    await expect(page.getByTestId('note-date-card')).not.toContainText('Our planning agenda')
    await expect(page.getByTestId('note-date-card').getByRole('button', { name: 'Open note' })).toHaveCount(0)
  } finally { await app.close() }
})

test('agenda detail cards support keyboard entry, dismissal and return focus without trapping the page', async () => {
  const { app, page } = await launch()
  try {
    const at = new Date(); at.setHours(12, 0, 0, 0)
    await page.clock.setFixedTime(at.getTime() - 60_000)
    const base = { start: at.toISOString(), end: new Date(at.getTime() + 30 * 60_000).toISOString() }
    await fake(app, 'calendarEvents', [
      { ...base, id: 'no-details', title: 'Focus time', attendees: [], url: '   ' },
      { ...base, id: 'people-only', title: 'In-person planning', attendees: [{ name: 'Ann Lee', email: 'ann@example.com' }, { name: 'Bo Park', email: null }], url: null },
      { ...base, id: 'link-only', title: 'Open office hours', attendees: [], url: 'https://meet.google.com/fak-eeve-ntx' },
    ])
    await page.reload()
    const event = (title: string) => page.getByTestId('event').filter({ has: page.getByRole('button', { name: title, exact: true }) })
    const details = page.getByTestId('event-details-content')
    await event('Focus time').getByTestId('event-details').click()
    await expect(details.getByRole('heading')).toHaveText('Focus time')
    await expect(details).toContainText('12:00 – 12:30 PM')
    await expect(details.getByRole('link')).toHaveCount(0)
    await expect(details.getByTestId('event-open')).toHaveText('Prepare note')
    await expect(details.getByTestId('event-open')).toBeVisible()
    expect(await details.evaluate(el => el.matches(':modal'))).toBe(false)
    await expect(details.getByRole('heading')).toBeFocused()
    await expect(details.getByRole('button', { name: 'Close', exact: true })).not.toBeFocused()
    await page.keyboard.press('Escape')
    await expect(details).toHaveCount(0)
    await expect(event('Focus time').getByTestId('event-details')).toBeFocused()

    const people = event('In-person planning')
    await people.getByTestId('event-details').click()
    const attendeeNames = details.getByRole('list', { name: 'People' }).getByRole('listitem')
    await expect(attendeeNames).toHaveText(['Ann Lee', 'Bo Park'])
    await expect(details.getByText('ann@example.com', { exact: true })).toHaveCount(0)
    await attendeeNames.first().hover()
    await expect(attendeeNames.first()).toHaveAttribute('title', 'ann@example.com')
    await expect(details.getByRole('link')).toHaveCount(0)
    await page.mouse.move(0, 0)
    await expect(details).toBeVisible()
    await expect(people).toHaveAttribute('data-selected', 'true')
    await details.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(details).toHaveCount(0)
    await expect(people.getByTestId('event-details')).toBeFocused()
    await expect(people).toHaveAttribute('data-selected', 'false')

    const link = event('Open office hours')
    await link.getByTestId('event-details').focus()
    await expect(link.getByTestId('event-details')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(details.getByRole('heading')).toHaveText('Open office hours')
    await expect(details.getByRole('link', { name: 'Join meeting' })).toHaveAttribute('href', 'https://meet.google.com/fak-eeve-ntx')
    await expect(details.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(details.getByTestId('event-open')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(details.getByRole('link', { name: 'Join meeting' })).toBeFocused()
    await page.clock.setFixedTime(at.getTime() + 30 * 60_000)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(details.getByRole('link', { name: 'Join meeting' })).toHaveCount(0)
    await expect(details.getByTestId('event-open')).toBeVisible()
    // The card is nonmodal: a click in the rest of the page dismisses it and still works.
    await page.getByTestId('nav-chat').click()
    await expect(page.getByTestId('chat-page')).toBeVisible()
    await expect(details).toHaveCount(0)
  } finally { await app.close() }
})

test('each agenda day shows only its own meetings, once, even when a meeting is on two calendars', async () => {
  const { app, page } = await launch()
  try {
    const day = (offset: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(hour, 0, 0, 0); return d }
    // a meeting shared onto a second calendar comes from the Mac twice, with the same id
    const on = (offset: number, hour: number, title: string, calendar = 'Work') => {
      const at = day(offset, hour)
      return { id: `${title}:${at.toISOString()}`, title, calendar, start: at.toISOString(), end: new Date(at.getTime() + 30 * 60_000).toISOString(), attendees: [], url: null }
    }
    await fake(app, 'calendarEvents', [
      on(0, 9, 'Standup'), on(0, 9, 'Standup', 'Shared'), on(0, 12, 'Speed round'), on(0, 12, 'Speed round', 'Shared'),
      on(1, 8, 'Swimming'), on(1, 9, 'Standup'), on(1, 9, 'Standup', 'Shared'), on(1, 13, 'Lunch'),
      on(2, 9, 'Vendor call'), on(2, 9, 'Vendor call', 'Shared'), on(2, 11, 'Dedupe review'), on(2, 11, 'Dedupe review', 'Shared'),
    ])
    await page.reload()
    const titles = page.getByTestId('coming-up').locator('.agenda-title')
    const expectDay = async (list: string[]) => {
      await expect(titles).toHaveText(list)
      // and it stays that way: no rows from another day linger once the list settles
      await page.waitForTimeout(300)
      await expect(titles).toHaveText(list)
    }
    const today = ['Standup', 'Speed round'], tomorrow = ['Swimming', 'Standup', 'Lunch'], after = ['Vendor call', 'Dedupe review']
    await expectDay(today)
    await selectUpcomingAgendaDay(page, 1)
    await expectDay(tomorrow)
    await selectUpcomingAgendaDay(page, 2)
    await expectDay(after)
    await selectUpcomingAgendaDay(page, 1)
    await expectDay(tomorrow)
    await page.getByRole('button', { name: 'Today', exact: true }).click()
    await expectDay(today)
    // a day picked on the week strip (tomorrow is on it unless today is Saturday)
    const strip = page.getByRole('button', { name: day(1, 12).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), exact: true })
    if (await strip.count()) { await strip.click(); await expectDay(tomorrow) }
  } finally { await app.close() }
})

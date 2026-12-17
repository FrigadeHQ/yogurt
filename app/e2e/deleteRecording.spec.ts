import { closeSettings, openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
/** settings: what settings.json held before this launch (a profile from before What Yogurt keeps) */
async function launch(env: Record<string, string> = {}, settings?: object) {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-audio-delete-'))
  if (settings) writeFileSync(join(userData, 'settings.json'), JSON.stringify(settings))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page, userData }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
// settings.json is written by the first change made in Settings
const saved = (userData: string) => existsSync(join(userData, 'settings.json')) ? JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) : {}

test('deleting audio asks first, preserves the note and search, and survives Trash restore and reopening', async () => {
  const { app, page, userData } = await launch()
  try {
    const id = await fake<string>(app, 'bigMeeting', 8)
    await page.evaluate(async id => { await window.yogurt.notes.setMine(id, 'Keep the launch decision.', 1); await window.yogurt.notes.setEnhanced(id, '## Launch\n- Keep the summary.', 1) }, id)
    await fake(app, 'go', `/note/${id}`)
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    const before = await page.evaluate(async id => ({ meeting: await window.yogurt.meetings.get(id), notes: await window.yogurt.notes.get(id), lines: await window.yogurt.transcript.get(id) }), id)
    await page.getByTestId('recording-menu').click()
    await page.getByTestId('recording-delete').click()
    await expect(page.getByTestId('recording-delete-cancel')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('recording-delete-confirm')).toHaveCount(0)
    expect(existsSync(join(userData, 'meetings', id, 'me.wav'))).toBe(true)
    await page.getByTestId('recording-menu').click()
    await page.getByTestId('recording-delete').click()
    await page.getByTestId('recording-delete-yes').click()
    await expect(page.getByTestId('player')).toHaveCount(0)
    await expect(page.getByTestId('recording-delete-confirm')).toHaveCount(0)
    expect(existsSync(join(userData, 'meetings', id, 'me.wav'))).toBe(false)
    expect(await page.evaluate(id => window.yogurt.audio.tracks(id), id)).toEqual([])
    const toast = page.getByTestId('recording-deleted-toast')
    await expect(toast).toContainText('Recording deleted')
    await expect(page.getByTestId('recording-settings')).toHaveText('Settings')
    expect(await toast.evaluate(el => ['.app-toast-title', '[data-testid=recording-settings]'].every(selector => {
      const text = el.querySelector(selector)!, range = document.createRange(); range.selectNodeContents(text)
      return new Set(Array.from(range.getClientRects()).map(r => r.top)).size === 1 && text.scrollWidth <= text.clientWidth
    }))).toBe(true)
    await page.getByTestId('recording-settings').click()
    await expect(page.getByTestId('settings')).toBeVisible()
    await expect(page.getByTestId('retention-audio-choice')).toBeFocused()
    await expect(page.getByTestId('retention-audio-choice')).toHaveValue('never')
    expect((await page.evaluate(() => window.yogurt.settings.get())).retention.audio).toBeNull()
    expect(await page.getByTestId('retention-audio').evaluate(el => {
      const row = el.getBoundingClientRect(), viewport = el.closest('.settings-scroll')!.getBoundingClientRect()
      return row.top >= viewport.top && row.bottom <= viewport.bottom
    })).toBe(true)
    // one line of text: each row's label sits on one line
    expect(await page.getByTestId('retention-audio').locator('.settings-label').evaluate(el => {
      const range = document.createRange(); range.selectNodeContents(el)
      return new Set(Array.from(range.getClientRects()).map(r => r.top)).size
    })).toBe(1)
    const after = await page.evaluate(async id => ({ meeting: await window.yogurt.meetings.get(id), notes: await window.yogurt.notes.get(id), lines: await window.yogurt.transcript.get(id) }), id)
    expect(after).toEqual(before)
    await page.evaluate(async id => { await window.yogurt.meetings.trash(id); await window.yogurt.meetings.restore(id) }, id)
    await fake(app, 'go', '/')
    await fake(app, 'go', `/note/${id}`)
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    await expect(page.getByTestId('transcript-line')).toHaveCount(8)
    await expect(page.getByTestId('player')).toHaveCount(0)
    await page.getByTestId('chat-open').click()
    await page.getByTestId('chat-input').fill('What was discussed?')
    await page.getByTestId('chat-input').press('Enter')
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.chat.get(id), id))?.turns.at(-1)?.answer, { timeout: 30_000 }).toBeTruthy()
    expect((await page.evaluate(() => window.yogurt.search.query('launch'))).some(hit => hit.meetingId === id)).toBe(true)
  } finally { await app.close() }
})

test('the Settings link for recordings leaves focus on the audio rule, whenever the window next draws', async () => {
  const { app, page } = await launch()
  try {
    // Hold the window's next frames, so the rule takes focus before the dialog has finished its own first focus.
    await page.evaluate(() => {
      const frame = window.requestAnimationFrame, held: FrameRequestCallback[] = []
      window.requestAnimationFrame = callback => held.push(callback)
      ;(window as unknown as { releaseFrames(): Promise<void> }).releaseFrames = () => new Promise(done => {
        window.requestAnimationFrame = frame
        for (const callback of held) frame(callback)
        frame(() => done())
      })
      window.yogurt.nav.go('/settings/recordings')
    })
    const choice = page.getByTestId('retention-audio-choice')
    await expect(choice).toBeFocused()
    await page.evaluate(() => (window as unknown as { releaseFrames(): Promise<void> }).releaseFrames())
    await expect(choice).toBeFocused()
  } finally { await app.close() }
})

test('audio deleted once the summary is saved goes only after the saved transcript and summary, and updates the open player', async () => {
  const { app, page, userData } = await launch({ YOGURT_FAKE_NOTES_MODEL_MS: '16000' })
  try {
    await openFromCorner(page, 'settings-open', 'storage')
    const choice = page.getByTestId('retention-audio-choice')
    await expect(choice).toHaveValue('never')
    await choice.selectOption('0'); await expect(choice).toHaveValue('0')
    await expect.poll(() => saved(userData).audioDays).toBe(0)
    await closeSettings(page)
    await page.locator('#workspace-actions').getByRole('button', { name: 'Record', exact: true }).click()
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.transcript.get(id), id)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    await page.getByTestId('note-stop').click()
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    await expect(page.getByTestId('player')).toBeVisible()
    expect(existsSync(join(userData, 'meetings', id, 'me.wav'))).toBe(true)
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.notes.get(id), id)).status, { timeout: 40_000 }).toBe('done')
    await expect(page.getByTestId('player')).toHaveCount(0)
    expect(existsSync(join(userData, 'meetings', id, 'me.wav'))).toBe(false)
    expect((await page.evaluate(id => window.yogurt.transcript.get(id), id)).length).toBeGreaterThan(0)
  } finally { await app.close() }
})

test('@everywhere a backup with deleted audio restores text without recreating recordings', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'yogurt-audio-backup-')), 'backup.zip')
  const a = await launch({ YOGURT_BACKUP_PATH: file })
  let id: string
  try {
    id = await fake<string>(a.app, 'bigMeeting', 4)
    expect(await a.page.evaluate(id => window.yogurt.audio.delete(id), id)).toBe('deleted')
    await openFromCorner(a.page, 'settings-open', 'storage', 'backup'); await a.page.getByTestId('backup-export').click()
    await expect(a.page.getByTestId('backup-said')).toContainText('Exported 1 meeting')
  } finally { await a.app.close() }
  const b = await launch({ YOGURT_BACKUP_PATH: file })
  try {
    await openFromCorner(b.page, 'settings-open', 'storage', 'backup'); await b.page.getByTestId('backup-import').click()
    await expect(b.page.getByTestId('backup-said')).toHaveText('Added 1 meeting.')
    expect(await b.page.evaluate(id => window.yogurt.audio.tracks(id), id)).toEqual([])
    expect((await b.page.evaluate(id => window.yogurt.transcript.get(id), id)).length).toBe(4)
  } finally { await b.app.close() }
})

test('a meeting with deleted audio resumes after its retained transcript', async () => {
  const { app, page } = await launch({ YOGURT_FAKE_LLM_MS: '1' })
  try {
    await page.locator('#workspace-actions').getByRole('button', { name: 'Record', exact: true }).click()
    const id = (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.transcript.get(id), id)).length, { timeout: 20_000 }).toBeGreaterThan(0)
    await page.getByTestId('note-stop').click()
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.notes.get(id), id)).status).toBe('done')
    const before = await page.evaluate(id => window.yogurt.transcript.get(id), id)
    expect(await page.evaluate(id => window.yogurt.audio.delete(id), id)).toBe('deleted')
    expect(await page.evaluate(id => window.yogurt.meetings.resume(id), id)).toEqual({ id })
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.transcript.get(id), id)).length, { timeout: 20_000 }).toBeGreaterThan(before.length)
    await page.getByTestId('note-stop').click()
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.notes.get(id), id)).status).toBe('done')
    const after = await page.evaluate(id => window.yogurt.transcript.get(id), id)
    expect(after.slice(0, before.length)).toEqual(before)
    expect(after[before.length].startMs).toBeGreaterThanOrEqual(Math.max(...before.map(s => s.endMs)))
    expect(await page.evaluate(id => window.yogurt.audio.tracks(id), id)).toEqual(['me', 'them'])
  } finally { await app.close() }
})


test('an audio rule leaves recordings that have no summary yet, and asks before deleting earlier ones that do', async () => {
  const { app, page, userData } = await launch({ YOGURT_FAKE_LLM_MS: '1' })
  try {
    const id = await fake<string>(app, 'bigMeeting', 4)
    await openFromCorner(page, 'settings-open', 'storage')
    // no summary yet: nothing qualifies, so it is saved without asking, and the audio stays
    await page.getByTestId('retention-audio-choice').selectOption('0')
    await expect.poll(() => saved(userData).audioDays).toBe(0)
    expect(await page.evaluate(id => window.yogurt.audio.tracks(id), id)).toEqual(['me', 'them'])
    await page.getByTestId('retention-audio-choice').selectOption('never')
    await page.evaluate(id => window.yogurt.notes.writeAgain(id), id)
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.notes.get(id), id)).status).toBe('done')
    expect(existsSync(join(userData, 'meetings', id, 'me.wav'))).toBe(true)
    await page.getByTestId('retention-audio-choice').selectOption('0')
    await expect(page.getByTestId('retention-confirm')).toContainText('1 meeting already qualifies. Its audio is deleted now.')
    await page.getByTestId('retention-confirm-cancel').click()
    await expect(page.getByTestId('retention-audio-choice')).toHaveValue('never')
    expect(existsSync(join(userData, 'meetings', id, 'me.wav'))).toBe(true)
    await page.getByTestId('retention-audio-choice').selectOption('0')
    await page.getByTestId('retention-confirm-yes').click()
    await expect.poll(() => page.evaluate(id => window.yogurt.audio.tracks(id), id)).toEqual([])
    expect((await page.evaluate(id => window.yogurt.transcript.get(id), id)).length).toBe(4)
  } finally { await app.close() }
})


test('the audio switch from before rules, turned off, leaves older recordings when their summaries are generated later, and deletes newer ones', async () => {
  const { app, page, userData } = await launch({ YOGURT_FAKE_LLM_MS: '1' }, { keepRecordings: false, recordingsOffAt: Date.now() })
  try {
    const older = await fake<string>(app, 'bigMeeting', 4), newer = await fake<string>(app, 'bigMeeting', 4)
    await fake(app, 'endedDaysAgo', [older, 1])
    await openFromCorner(page, 'settings-open', 'storage')
    // that profile's dropdown shows what the switch did
    await expect(page.getByTestId('retention-audio-choice')).toHaveValue('0')
    await page.evaluate(id => window.yogurt.notes.writeAgain(id), older)
    await expect.poll(async () => (await page.evaluate(id => window.yogurt.notes.get(id), older)).status).toBe('done')
    expect(await page.evaluate(id => window.yogurt.audio.tracks(id), older)).toEqual(['me', 'them'])
    expect(existsSync(join(userData, 'meetings', older, 'me.wav'))).toBe(true)
    await page.evaluate(id => window.yogurt.notes.writeAgain(id), newer)
    await expect.poll(() => page.evaluate(id => window.yogurt.audio.tracks(id), newer)).toEqual([])
    expect(existsSync(join(userData, 'meetings', newer, 'me.wav'))).toBe(false)
    // picking a rule replaces the switch's keys
    await page.getByTestId('retention-audio-choice').selectOption('never')
    await expect.poll(() => saved(userData)).not.toHaveProperty('keepRecordings')
    expect(saved(userData)).not.toHaveProperty('recordingsOffAt')
  } finally { await app.close() }
})


test('manual deletion with an audio rule picked confirms without offering Settings', async () => {
  const { app, page } = await launch()
  try {
    const id = await fake<string>(app, 'bigMeeting', 4)
    await page.evaluate(() => window.yogurt.settings.setRetention('audio', 30))
    await fake(app, 'go', `/note/${id}`)
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    await page.getByTestId('recording-menu').click()
    await page.getByTestId('recording-delete').click()
    await page.getByTestId('recording-delete-yes').click()
    await expect(page.getByTestId('recording-deleted-toast')).toContainText('Recording deleted')
    await expect(page.getByTestId('recording-settings')).toHaveCount(0)
    expect((await page.evaluate(() => window.yogurt.settings.get())).retention.audio).toBe(30)
  } finally { await app.close() }
})

import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/main/store'
import { wavOf } from '../src/main/fakeCapture'

const main = join(import.meta.dirname, '../out/main/index.js')

test('after a crash, the next launch offers Resume recording and opens the interrupted note ready to resume', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-interrupted-'))
  const store = openStore(join(profile, 'yogurt.db'))
  let id: string
  try {
    id = store.createMeeting({ title: 'Interrupted standup', startedAt: Date.now() - 60_000, endedAt: null, eventId: null, app: null, attendees: [], state: 'recording' }).id
  } finally { store.close() }
  mkdirSync(join(profile, 'meetings', id), { recursive: true })
  for (const track of ['me', 'them']) writeFileSync(join(profile, 'meetings', id, `${track}.wav`), wavOf([]))

  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect.poll(() => page.evaluate(id => window.yogurt.meetings.get(id).then(m => m?.endedAt), id)).not.toBeNull()
    const toast = page.getByTestId('resume-offer-toast')
    await expect(toast).toBeVisible()
    await expect(toast).toContainText('Recording · Interrupted standup')
    await toast.getByRole('button', { name: 'Resume recording', exact: true }).click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toBe(`/note/${id}`)
    await expect(toast).toHaveCount(0)
  } finally { await app.close() }
})

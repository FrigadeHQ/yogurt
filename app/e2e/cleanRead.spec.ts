import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')

async function launch(userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page, userData }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>

test('the transcript reads Clean by default, Verbatim shows every word, and the choice is remembered', async () => {
  let { app, page, userData } = await launch()
  try {
    const id = await fake<string>(app, 'messyMeeting')
    await fake(app, 'go', `/note/${id}`)
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    const text = page.getByTestId('transcript-text'), turns = page.getByTestId('transcript-turn')
    const clean = page.getByTestId('transcript-mode-clean'), verbatim = page.getByTestId('transcript-mode-verbatim')

    // Clean: no um, uh or stutters, and the mm-hmm that cut Ann's sentence in two is left out, so her turn reads as one
    await expect(clean).toHaveAttribute('aria-pressed', 'true')
    await expect(text).toHaveText(['So, how is the launch looking?', 'Pretty good. I think the site is ready,', 'and we can ship it on Tuesday.',
      "Great. I don't think we need another review.", 'No. One more review just to be safe.'])
    await expect(turns).toHaveCount(4)
    // the merged turn keeps the time of its first line
    await expect(turns.nth(1).locator('.turn-time')).toHaveText('0:03')

    // Verbatim: word for word, as saved
    await verbatim.click()
    await expect(verbatim).toHaveAttribute('aria-pressed', 'true')
    await expect(clean).toHaveAttribute('aria-pressed', 'false')
    await expect(text).toHaveText(['Um, so, how is the the launch looking?', 'Uh, pretty good. I I think the site is ready,', 'Mm-hmm.', 'and we we can ship it on Tuesday.',
      "Great. I don't think we need, uh, another review.", 'No, no, no. One more review, you know, just to be safe.'])
    await expect(turns).toHaveCount(6)

    // remembered after a restart
    await expect.poll(() => page.evaluate(() => window.yogurt.settings.get().then((s) => s.cleanTranscript))).toBe(false)
    await app.close()
    ;({ app, page } = await launch(userData))
    await fake(app, 'go', `/note/${id}`)
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    await expect(page.getByTestId('transcript-mode-verbatim')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('transcript-text')).toHaveCount(6)
  } finally { await app.close() }
})

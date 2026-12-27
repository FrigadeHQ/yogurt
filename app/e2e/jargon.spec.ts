import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')

async function launch(userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-')), env: Record<string, string> = {}) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, ...env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page, userData }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
type Prompts = { whisper: string[]; notes: string[] }

test('dictionary words: added with Enter or the Add button, never twice, removed with ×, kept after relaunch', async () => {
  const a = await launch()
  const { page } = a
  try {
    await openFromCorner(page, 'settings-open', 'dictionary')
    const words = page.getByTestId('dictionary-words')
    const input = page.getByTestId('dictionary-word')
    const chips = words.getByTestId('dictionary-entry')
    await input.fill('  zentrik ')
    await input.press('Enter')
    await expect(chips).toHaveText(['zentrik'])
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('')

    await input.fill('PostHog')
    await words.getByRole('button', { name: 'Add word', exact: true }).click()
    await expect(chips).toHaveText(['zentrik', 'PostHog'])
    await expect(input).toBeFocused()

    // the same term again, in another case, is not added twice, and the field says why until it changes
    await input.fill('ZENTRIK')
    await input.press('Enter')
    await expect(page.getByTestId('dictionary-error')).toHaveText('That word or spelling is already in the dictionary.')
    await expect(chips).toHaveText(['zentrik', 'PostHog'])
    await input.fill('')
    await expect(page.getByTestId('dictionary-error')).toHaveCount(0)

    await page.getByRole('button', { name: 'Remove PostHog' }).click()
    await expect(chips).toHaveText(['zentrik'])

    await input.fill('SOC 2')
    await input.press('Enter')
    await input.fill('Kubernetes')
    await input.press('Enter')
    await expect(chips).toHaveText(['zentrik', 'SOC 2', 'Kubernetes'])
    await page.getByRole('button', { name: 'Remove Kubernetes' }).click()
    await expect(chips).toHaveText(['zentrik', 'SOC 2'])
    // words are not replacements: that list stays empty
    await expect(page.getByTestId('dictionary-replacements').getByTestId('dictionary-entry')).toHaveCount(0)
    await expect.poll(() => JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')).jargon).toEqual(['zentrik', 'SOC 2'])
  } finally { await a.app.close() }

  const b = await launch(a.userData)
  try {
    await openFromCorner(b.page, 'settings-open', 'dictionary')
    await expect(b.page.getByTestId('dictionary-words').getByTestId('dictionary-entry')).toHaveText(['zentrik', 'SOC 2'])
  } finally { await b.app.close() }
})

// whisper takes the meeting's words as its prompt; Parakeet takes none (its lines are respelled after), so this one
// runs with whisper reading everything (YOGURT_ASR=whisper)
test('dictionary words reach whisper and the notes', async () => {
  const { app, page } = await launch(undefined, { YOGURT_ASR: 'whisper' })
  try {
    await openFromCorner(page, 'settings-open', 'dictionary')
    const input = page.getByTestId('dictionary-word')
    const chips = page.getByTestId('dictionary-words').getByTestId('dictionary-entry')
    // one at a time: the field is busy while a word saves
    for (const [i, term] of ['Kubernetes', 'PostHog'].entries()) { await input.fill(term); await input.press('Enter'); await expect(chips).toHaveCount(i + 1) }
    await fake(app, 'trayClick', 'new')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await expect.poll(async () => (await fake<Prompts>(app, 'prompts')).whisper.at(-1), { timeout: 30_000 }).toContain('We talk about Kubernetes and PostHog.')
    await expect.poll(async () => (await page.evaluate((id) => window.yogurt.transcript.get(id), (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length))).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
    await page.getByTestId('note-stop').click()
    await expect.poll(async () => (await fake<Prompts>(app, 'prompts')).notes.some((p) => p.includes('These are spelled right: Kubernetes, PostHog')), { timeout: 60_000 }).toBe(true)
  } finally { await app.close() }
})

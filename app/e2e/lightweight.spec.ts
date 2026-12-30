import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
async function launch() {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  return { app, page }
}
const go = (app: ElectronApplication, route: string) =>
  app.evaluate((_e, route) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__.go(route), route)

test('Lightweight transcription is a switch in Settings → Beta: on, it fetches TinyASR for the language spoken', async () => {
  const { app, page } = await launch()
  try {
    await go(app, '/settings/beta')
    const toggle = page.getByTestId('settings-beta-lightweightTranscription-toggle')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await go(app, '/settings/models')
    const models = page.getByTestId('settings-models')
    await expect(models).toContainText('TinyASR (English, Russian, Ukrainian)')
  } finally { await app.close() }
})

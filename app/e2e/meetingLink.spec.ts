import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
const launch = (userData: string, ...args: string[]) => electron.launch({ args: [main, ...args], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
const state = (app: ElectronApplication) => app.evaluate(() => {
  const { route, presented } = (globalThis as any).__fake__.main()
  return { route, presented, recording: (globalThis as any).__fake__.widget().view }
}) as Promise<{ route: string; presented: number; recording: unknown }>
/** the link as a Mac hands it to a running Yogurt, and as Windows and Linux do: a second start with it as an argument */
const openUrl = (app: ElectronApplication, link: string) => app.evaluate(({ app }, link) => { app.emit('open-url', { preventDefault() {} }, link) }, link)
const startAgain = (app: ElectronApplication, link: string) => app.evaluate(({ app }, link) => { app.emit('second-instance', {}, ['yogurt', link]) }, link)

test('@everywhere a yogurt://meeting link opens that meeting, and the meeting list when there is no such meeting', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-e2e-'))
  let app = await launch(userData)
  let id = ''
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    id = await app.evaluate(() => (globalThis as any).__fake__.bigMeeting(2)) as string
    const before = (await state(app)).presented

    await openUrl(app, `yogurt://meeting/${id}`)
    await expect(page.getByTestId('note')).toBeVisible()
    expect(await state(app)).toMatchObject({ route: `/note/${id}`, presented: before + 1 })

    await openUrl(app, 'yogurt://meeting/no-such-meeting')
    await expect(page.getByTestId('home')).toBeVisible()
    expect((await state(app)).route).toBe('')

    await startAgain(app, `yogurt://meeting/${id}`)
    await expect(page.getByTestId('note')).toBeVisible()

    // anything else in a link is not followed: the meeting list, and nothing started
    for (const link of [`yogurt://meeting/${id}/../../settings`, `yogurt://settings`, `yogurt://meeting/${id}?record=1`]) {
      await startAgain(app, `yogurt://meeting/${id}`)
      await expect(page.getByTestId('note')).toBeVisible()
      await startAgain(app, link)
      await expect(page.getByTestId('home')).toBeVisible()
      expect(await state(app)).toMatchObject({ route: '', recording: null })
    }
  } finally { await app.close() }

  // Yogurt closed: Windows and Linux start it with the link, and its window opens on the meeting
  app = await launch(userData, `yogurt://meeting/${id}`)
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('note')).toBeVisible({ timeout: 15_000 })
    expect((await state(app)).route).toBe(`/note/${id}`)
  } finally { await app.close() }
})

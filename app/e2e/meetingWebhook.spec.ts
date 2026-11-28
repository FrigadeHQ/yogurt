import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openFromCorner } from './cornerNavigation'

test('a configured webhook receives structured text only after the transcript and summary have been saved', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-meeting-webhook-'))
  const deliveries: string[] = []
  const server = createServer((req, res) => {
    req.setEncoding('utf8')
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => { deliveries.push(body); res.writeHead(204).end() })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('The test receiver did not bind a TCP port')
    const app = await electron.launch({
      args: [join(import.meta.dirname, '../out/main/index.js')],
      env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, YOGURT_FAKE_LLM_MS: '220' },
    })
    try {
      const page = await app.firstWindow()
      await expect(page.getByTestId('home')).toBeVisible()
      await openFromCorner(page, 'settings-open')
      const settings = page.getByTestId('meeting-webhook')
      await settings.getByRole('button', { name: 'Connect', exact: true }).click()
      await settings.getByLabel('Webhook URL').fill(`http://127.0.0.1:${address.port}/meetings`)
      await settings.getByLabel('Signing secret').fill('fictional-integration-secret')
      await settings.getByLabel('Include transcript text and speaker names').check()
      await settings.getByRole('button', { name: 'Turn on', exact: true }).click()
      await expect(settings.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()

      await page.getByTestId('nav-home').click()
      await page.locator('#workspace-actions').getByRole('button', { name: 'Record', exact: true }).click()
      await page.getByTestId('note-transcript-toggle').click()
      await expect(page.getByTestId('transcript-line').first()).toBeVisible({ timeout: 20_000 })
      expect(deliveries).toHaveLength(0)
      const id = await page.evaluate(async () => (await window.yogurt.nav.current()).split('/').at(-1)!)
      const notes = () => page.evaluate(id => window.yogurt.notes.get(id), id)
      await page.getByTestId('note-stop').click()
      await expect.poll(async () => (await notes()).status, { timeout: 20_000 }).toBe('writing')
      // The webhook polls every two seconds. Let a poll run while the fake model is still writing.
      await new Promise(resolve => setTimeout(resolve, 2_500))
      expect(await notes()).toMatchObject({ status: 'writing', enhanced: null })
      expect(deliveries).toHaveLength(0)
      await expect.poll(() => deliveries.length, { timeout: 25_000 }).toBe(1)
      expect(await notes()).toMatchObject({ status: 'done', enhanced: expect.stringContaining('Launch plan') })
      const event = JSON.parse(deliveries[0]!)
      expect(event).toMatchObject({ type: 'meeting.transcript_ready', revision_sequence: 1 })
      expect(event.segments.some((segment: { text: string }) => !!segment.text)).toBe(true)
    } finally { await app.close() }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    rmSync(userData, { recursive: true, force: true })
  }
})

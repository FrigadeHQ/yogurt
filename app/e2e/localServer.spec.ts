import { _electron as electron, expect, test } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a local server reads a saved meeting only when confirmed', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-local-read-'))
  const app = await electron.launch({
    args: [join(import.meta.dirname, '../out/main/index.js')],
    env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData, YOGURT_FAKE_LLM_MS: '2' },
  })
  const paths: string[] = []
  const server = createServer((req, res) => {
    paths.push(req.url!)
    req.resume()
    res.end(JSON.stringify({ text: '门店定制。' }))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No local server')
    const page = await app.firstWindow()
    await page.locator('#workspace-actions').getByRole('button', { name: 'Record', exact: true }).click()
    await page.getByTestId('note-transcript-toggle').click()
    await expect(page.getByTestId('transcript-text').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('note-stop').click()
    await expect(page.getByTestId('note-state')).not.toHaveAttribute('data-state', 'recording')
    await page.getByTestId('note-menu-button').click()
    await page.getByTestId('note-local-asr').click()
    const port = page.getByTestId('local-asr-port')
    const confirm = page.getByTestId('local-asr-confirm')
    await port.fill('65536')
    await expect(confirm).toBeDisabled()
    await port.fill(String(address.port))
    await expect(page.getByTestId('local-asr-model')).toHaveValue('sensevoice')
    expect(paths).toHaveLength(0)
    await confirm.click()
    await expect(page.getByTestId('transcript-text').first()).toHaveText('门店定制。', { timeout: 15_000 })
    expect(paths.length).toBeGreaterThan(0)
    expect(new Set(paths)).toEqual(new Set(['/v1/audio/transcriptions']))
  } finally {
    server.close()
    await app.close()
  }
})

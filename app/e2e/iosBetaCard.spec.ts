import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'node:path'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

for (const theme of ['light', 'dark'] as const) test(`the sidebar offers the iOS beta once, and stays quiet after it is dismissed (${theme})`, async ({}, info) => {
  test.skip(process.platform === 'linux', 'the card is for Mac and Windows')
  // the first run is done, and the dictation card was put away earlier
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-ios-beta-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ welcomed: true, introSeen: true, dictationPromptHidden: true }))
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: dir } })
  try {
    const page = await app.firstWindow()
    await page.evaluate(() => window.yogurt.nav.go('/meetings'))
    await expect(page.getByTestId('home')).toBeVisible()
    await page.setViewportSize({ width: 1100, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const card = page.getByRole('article', { name: 'Join the iOS beta', exact: true })
    await expect(card).toBeInViewport()
    await expect(card).toContainText('Apple Watch')
    // the whole card is the link: no separate button, and a click anywhere on it reaches the title's button
    const link = card.getByRole('button', { name: 'Join the iOS beta', exact: true })
    await expect(card.getByRole('button')).toHaveCount(2)
    await expect(card).toHaveCSS('cursor', 'pointer')
    const box = (await card.boundingBox())!
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [box.x + box.width / 2, box.y + box.height - 8])).toBe('announcement-whole')
    await expect(link).toBeVisible()
    await page.screenshot({ path: info.outputPath('ios-beta-card-' + theme + '.png') })
    await card.getByRole('button', { name: 'Dismiss Join the iOS beta', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.yogurt.companion.betaOffer())).toBe(false)
    await page.reload()
    await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('article', { name: 'Join the iOS beta', exact: true, includeHidden: true })).toHaveCount(0)
  } finally { await app.close() }
})

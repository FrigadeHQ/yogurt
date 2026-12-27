import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// CI only: no local Electron launch or visual gallery.
test('Meetings shows its scrollbar while scrolling and Agenda reveals its scrollbar at the window edge', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-scroll-')) } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await app.evaluate(() => (globalThis as any).__fake__.manyMeetings({ n: 80, clean: true }))
    await page.reload()
    const library = page.locator('.native-library'), agenda = page.getByTestId('agenda-scroll')
    const transparent = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)'
    await expect(page.getByTestId('past-note').first()).toBeVisible()
    await page.mouse.move(0, 0)
    await page.getByTestId('search-open').focus()
    await expect(library).toHaveCSS('scrollbar-color', transparent)
    await library.hover()
    await page.mouse.wheel(0, 300)
    await expect(library).not.toHaveCSS('scrollbar-color', transparent)
    await expect.poll(() => library.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    // Leaving the pointer over Meetings shouldn't keep the scrollbar visible.
    await expect(library).toHaveCSS('scrollbar-color', transparent)
    // The library keeps its gutter so rows don't shift when the scrollbar appears.
    await expect(library).toHaveCSS('scrollbar-gutter', 'stable')
    await expect(agenda).toHaveCSS('scrollbar-width', 'thin')
    await expect(agenda).toHaveCSS('scrollbar-color', transparent)
    const edge = await agenda.evaluate(el => {
      const { top, height } = el.getBoundingClientRect()
      return { x: innerWidth - 1, y: top + height / 2 }
    })
    await page.mouse.move(edge.x, edge.y)
    await expect(agenda).not.toHaveCSS('scrollbar-color', transparent)
    await page.emulateMedia({ contrast: 'more' })
    await expect(library).toHaveCSS('scrollbar-color', 'auto')
    await expect(agenda).toHaveCSS('scrollbar-color', 'auto')
  } finally { await app.close() }
})

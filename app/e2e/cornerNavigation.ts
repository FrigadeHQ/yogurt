import type { SettingsDetail, SettingsSection } from '../src/shared/routes'
import { expect, type ElectronApplication, type Page } from '@playwright/test'

export async function revealSidebar(page: Page) {
  const panel = page.locator('#workspace-sidebar')
  if (await panel.getAttribute('inert') !== null) await page.getByTestId('sidebar-expand').press('ArrowDown')
  await expect(panel).toBeInViewport()
}

/** Open a corner menu destination, optionally continuing to a section or detail in Settings. */
export async function openFromCorner(page: Page, item: 'settings-open' | 'corner-trash' | 'corner-shared-links', section?: SettingsSection, detail?: SettingsDetail) {
  await revealSidebar(page)
  await page.getByTestId('corner-menu-button').click()
  const menu = page.getByTestId('corner-menu')
  await menu.getByTestId(item).click()
  await expect(menu).toHaveCount(0)
  if (item !== 'settings-open') {
    await expect(page.getByTestId(item === 'corner-trash' ? 'trash-page' : 'shared-links-page')).toBeVisible()
    return
  }
  await expect(page.getByTestId('settings')).toBeVisible()
  if (section) await page.getByTestId('settings-nav-' + section).click()
  if (section && detail) await openDetail(page, section, detail)
}

/** A detail page opens from its row on the page that owns it. */
export async function openDetail(page: Page, section: SettingsSection, detail: SettingsDetail) {
  await page.getByTestId('settings-open-' + detail).click()
  await expect(page.getByTestId(`settings-page-${section}-${detail}`)).toBeVisible()
}

export async function openTrash(page: Page) {
  await openFromCorner(page, 'corner-trash')
}

/** Command+, belongs to the Mac app menu, which keys sent to the page never reach; elsewhere the page handles Control+, itself. */
export async function pressSettingsShortcut(app: ElectronApplication, page: Page) {
  if (process.platform !== 'darwin') { await page.keyboard.press('Control+,'); return }
  expect(await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('settings')
    item?.click()
    return item?.accelerator
  })).toBe('Command+,')
}

export async function closeSettings(page: Page) {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-dialog')).toHaveCount(0)
}

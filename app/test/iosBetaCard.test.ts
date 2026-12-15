import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { iosBetaOffered, IOS_BETA_URL } from '../src/shared/companion'
import { LOCALES } from '../src/shared/i18n'

it('offers the iOS beta on a Mac or Windows PC after the first run, until it is dismissed or a phone is paired', () => {
  const s = { welcomed: true }
  expect(iosBetaOffered('darwin', s, false)).toBe(true)
  expect(iosBetaOffered('win32', s, false)).toBe(true)
  expect(iosBetaOffered('linux', s, false)).toBe(false)
  expect(iosBetaOffered('darwin', {}, false)).toBe(false)
  expect(iosBetaOffered('darwin', { welcomed: true, iosBetaPromptHidden: true }, false)).toBe(false)
  // someone with a paired iPhone already has the app
  expect(iosBetaOffered('darwin', s, true)).toBe(false)
})

it('links to TestFlight and names the Apple Watch in every language', () => {
  expect(IOS_BETA_URL).toMatch(/^https:\/\/testflight\.apple\.com\/join\//)
  const src = readFileSync(new URL('../src/renderer/src/components/Announcements.tsx', import.meta.url), 'utf8')
  expect(src).toContain("t('Join the iOS beta')")
  for (const { id } of LOCALES) {
    if (id === 'en') continue
    const table = JSON.parse(readFileSync(new URL(`../src/shared/locales/${id}.json`, import.meta.url), 'utf8'))
    expect(table['Join the iOS beta'], id).toBeTruthy()
    expect(table['Record meetings away from your computer with Yogurt for iPhone and Apple Watch.'], id).toContain('Apple Watch')
  }
})

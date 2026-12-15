import { useEffect, useState, useRef, createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { AnnouncementCard, Announcements, type Announcement } from '../src/renderer/src/components/Announcements'
import { toasts } from '../src/renderer/src/components/TrashToast'
import { LOCALES, setLanguage, t } from '../src/shared/i18n'
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useEffect: vi.fn(), useRef: vi.fn() }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); setLanguage('en') })
const settle = () => new Promise<void>(resolve => setImmediate(resolve))
async function offer(show: boolean, shortcut: string | null = null) {
  let visible: unknown = null
  const cleared = { current: new Set<string>() }
  vi.mocked(useRef).mockReturnValue(cleared)
  vi.mocked(useState).mockImplementation(() => [visible, (value: unknown) => { visible = typeof value === 'function' ? value(visible) : value } ] as never)
  const api = {
    granola: { offer: vi.fn(async () => show), dismiss: vi.fn(async () => {}), onChange: vi.fn((_refresh: () => void) => () => {}) },
    dictation: { offer: vi.fn(async (): Promise<{ shortcut: string } | null> => shortcut === null ? null : { shortcut }), dismiss: vi.fn(async () => {}), onSettings: vi.fn((_refresh: () => void) => () => {}) },
    meetings: { onChange: vi.fn((_refresh: () => void) => () => {}) }, nav: { go: vi.fn() },
    // these tests are about the other two cards: the iOS beta card is not offered
    companion: { betaOffer: vi.fn(async () => false), betaDismiss: vi.fn(async () => {}) },
  }
  vi.stubGlobal('window', { yogurt: api })
  expect(Announcements({})).toBeNull()
  const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]()
  await settle()
  const deck = Announcements({})!
  return { api, cards: deck.props.cards as Announcement[], cleanup, render: () => Announcements({})! }
}
function button(node: ReactNode, name: string): ReactElement<{ onClick(): void | Promise<void> }> {
  const el = node as ReactElement<{ className?: string; children?: ReactNode }>
  if (el?.props?.className?.split(' ').includes(name)) return el as never
  for (const child of [el?.props?.children].flat(Infinity) as ReactNode[]) { if (!child || typeof child !== 'object') continue; try { return button(child, name) } catch {} }
  throw Error('Button missing: ' + name)
}
it('renders only the eligible real Granola card, with its translated import label in every locale', async () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const { cards } = await offer(true)
    expect(cards.map(card => card.id)).toEqual(['granola'])
    const table = JSON.parse(readFileSync(new URL(`../src/shared/locales/${id}.json`, import.meta.url), 'utf8'))
    for (const key of ['Use Granola?', 'Connect Granola to bring your meetings into Yogurt.', 'Import now']) expect(table[key]).toBeTruthy()
    expect(table['Granola notes']).toBeUndefined()
    expect(table['Import from Granola']).toBeUndefined()
    expect(cards[0].title).toBe(table['Use Granola?'])
    expect(cards[0].body).toBe(table['Connect Granola to bring your meetings into Yogurt.'])
    expect(cards[0].action).toBe(table['Import now'])
    const html = renderToStaticMarkup(createElement(AnnouncementCard, { item:cards[0], dismiss:cards[0].dismiss }))
    expect(html).toContain(t('Import now'))
  }
})
it.each(['announcement-action', 'announcement-dismiss'])('persists clearing through %s and ignores a later true offer', async name => {
  const { api, cards, render } = await offer(true)
  const card = AnnouncementCard({ item:cards[0], dismiss:cards[0].dismiss })
  await button(card, name).props.onClick()
  expect(api.granola.dismiss).toHaveBeenCalledOnce()
  if (name === 'announcement-action') {
    expect(api.nav.go).toHaveBeenCalledExactlyOnceWith('/settings/import')
    expect(api.granola.dismiss.mock.invocationCallOrder[0]).toBeLessThan(api.nav.go.mock.invocationCallOrder[0])
  } else expect(api.nav.go).not.toHaveBeenCalled()
  expect(render().props.cards).toEqual([])
  api.granola.onChange.mock.calls[0][0]()
  await settle()
  expect(api.granola.offer).toHaveBeenCalledTimes(2)
  expect(render().props.cards).toEqual([])
})
it('keeps Import now retryable if saving the cleared record fails', async () => {
  const { api, cards, render } = await offer(true)
  api.granola.dismiss.mockRejectedValueOnce(Error('disk full'))
  await cards[0].open()
  expect(api.nav.go).not.toHaveBeenCalled()
  expect(render().props.cards).toHaveLength(1)
  expect(toasts.add).toHaveBeenCalledOnce()
  await cards[0].open()
  expect(api.nav.go).toHaveBeenCalledWith('/settings/import')
  expect(render().props.cards).toEqual([])
})
it('keeps the card absent when the existing Granola eligibility check says no', async () => {
  const { api, cards } = await offer(false)
  expect(api.granola.offer).toHaveBeenCalledOnce()
  expect(cards).toEqual([])
})
it.each(['Fn', 'F8', ''])('offers dictation first with the saved shortcut %j, then keeps the other card after dismissal', async shortcut => {
  const { api, cards, render } = await offer(true, shortcut)
  expect(cards.map(card => card.id)).toEqual(['dictation', 'granola'])
  expect((cards[0].art as ReactElement<{ shortcut: string }>).props.shortcut).toBe(shortcut)
  await cards[0].dismiss()
  expect(api.dictation.dismiss).toHaveBeenCalledOnce()
  expect(api.granola.dismiss).not.toHaveBeenCalled()
  expect(render().props.cards.map((card: Announcement) => card.id)).toEqual(['granola'])
  api.dictation.onSettings.mock.calls[0][0]()
  await settle()
  expect(render().props.cards.map((card: Announcement) => card.id)).toEqual(['granola'])
})
it('opens Dictation Settings only after saving the dismissal, without starting a second setup flow', async () => {
  const { api, cards, render } = await offer(false, 'F8')
  await button(AnnouncementCard({ item: cards[0], dismiss: cards[0].dismiss }), 'announcement-action').props.onClick()
  expect(api.dictation.dismiss).toHaveBeenCalledOnce()
  expect(api.nav.go).toHaveBeenCalledExactlyOnceWith('/settings/dictation')
  expect(api.dictation.dismiss.mock.invocationCallOrder[0]).toBeLessThan(api.nav.go.mock.invocationCallOrder[0])
  expect(render().props.cards).toEqual([])
})
it('keeps the dictation action retryable when its dismissal cannot be saved', async () => {
  const { api, cards, render } = await offer(false, 'F8')
  api.dictation.dismiss.mockRejectedValueOnce(Error('disk full'))
  await cards[0].open()
  expect(api.nav.go).not.toHaveBeenCalled()
  expect(render().props.cards).toHaveLength(1)
  expect(toasts.add).toHaveBeenCalledOnce()
  await cards[0].open()
  expect(api.nav.go).toHaveBeenCalledExactlyOnceWith('/settings/dictation')
  expect(render().props.cards).toEqual([])
})
it('removes dictation when a settings change makes it ineligible and leaves import available', async () => {
  const { api, render } = await offer(true, 'F8')
  api.dictation.offer.mockResolvedValue(null)
  api.dictation.onSettings.mock.calls[0][0]()
  await settle()
  expect(render().props.cards.map((card: Announcement) => card.id)).toEqual(['granola'])
})
it('keeps the eligible card when the other offer cannot be read', async () => {
  const { api, render } = await offer(true, 'F8')
  api.granola.offer.mockRejectedValueOnce(Error('unavailable'))
  api.dictation.onSettings.mock.calls[0][0]()
  await settle()
  expect(render().props.cards.map((card: Announcement) => card.id)).toEqual(['dictation'])
  api.dictation.offer.mockRejectedValueOnce(Error('unavailable'))
  api.dictation.onSettings.mock.calls[0][0]()
  await settle()
  expect(render().props.cards.map((card: Announcement) => card.id)).toEqual(['granola'])
})
it('presents the dictation title, benefit and action in every supported language', async () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const { cards } = await offer(false, 'F8')
    const table = JSON.parse(readFileSync(new URL(`../src/shared/locales/${id}.json`, import.meta.url), 'utf8'))
    const keys = ['Dictate anywhere', 'Talk instead of type in any app.', 'Try dictation']
    for (const key of keys) expect(table[key], `${id}: ${key}`).toBeTruthy()
    expect([cards[0].title, cards[0].body, cards[0].action]).toEqual(keys.map(key => table[key]))
  }
})
it('has no fixture layer or fictional announcement copy in shipped source', () => {
  const source = fileURLToPath(new URL('../src/', import.meta.url))
  function files(dir: string): string[] { return readdirSync(dir, { withFileTypes:true }).flatMap(file => file.isDirectory() ? files(join(dir,file.name)) : [join(dir,file.name)]) }
  for (const file of files(source).filter(file => /\.(tsx?|json|css)$/.test(file))) {
    expect(readFileSync(file,'utf8'), file).not.toMatch(/mockAnnouncements|MockAnnouncements|announcementPreview|YOGURT_MOCK_ANNOUNCEMENTS|This is a temporary announcement\.|Related notes|Weekly recap/)
  }
})

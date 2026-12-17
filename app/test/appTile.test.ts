import { createElement, useSyncExternalStore } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { APP_ICON_ALTERNATES, colouredAppIcon, type AppIcon as Choice } from '../src/shared/appIcon'
import { appIconImage, applyAppIcon, appTile } from '../src/renderer/src/appIcon'
import { AppIcon } from '../src/renderer/src/components/Logo'
import { PromptCard } from '../src/renderer/src/windows/Prompt'
import type { PromptView } from '../src/shared/types'

vi.mock('react', async original => { const react = await original<typeof import('react')>(); return { ...react, useSyncExternalStore: vi.fn(react.useSyncExternalStore) } })
afterEach(() => { applyAppIcon('dynamic'); vi.mocked(useSyncExternalStore).mockClear() })

const alternates = Object.keys(APP_ICON_ALTERNATES) as Exclude<Choice, 'dynamic'>[]
const tile = (props: { onboarding?: boolean } = {}) => renderToStaticMarkup(createElement(AppIcon, { className: 'call-prompt-icon', ...props }))
const cards: PromptView[] = [
  { kind: 'reminder', key: 'event', title: 'Weekly sync', start: 180_000, end: 3_180_000 },
  { kind: 'start', key: 'call', app: null, title: 'Weekly sync' },
  { kind: 'stop', meetingId: 'meeting', title: 'Weekly sync' },
]

it('Dynamic keeps its own light and dark tiles', () => {
  expect(appTile('dynamic', false)).toMatch(/128x128\.png$/)
  expect(appTile('dynamic', true)).toBe('./prompt-icon-dark.png')
  expect(new Set((['dynamic', ...alternates] as Choice[]).map(icon => appTile(icon, false))).size).toBe(alternates.length + 1)
  expect(tile()).toBe(`<picture class="call-prompt-icon"><source media="(prefers-color-scheme: dark)" srcSet="./prompt-icon-dark.png"/><img src="${appTile('dynamic', false)}" alt="" class="size-full"/></picture>`)
})

it.each(alternates)('%s is one picture from the icon set in light and dark', icon => {
  expect(appTile(icon, false)).toMatch(new RegExp(`app-icons/${icon}\\.png$`))
  expect(appTile(icon, true)).toBe(appTile(icon, false))
  applyAppIcon(icon)
  expect(tile()).toBe(`<picture class="call-prompt-icon"><img src="${appIconImage(icon)}" alt="" class="size-full"/></picture>`)
})

it.each(cards)('the $kind card draws the picked icon, and the Dynamic tiles when Dynamic is picked again', view => {
  const card = () => renderToStaticMarkup(createElement(PromptCard, { view, onAction() {} }))
  expect(card()).toContain(tile())
  applyAppIcon('proof')
  expect(card()).toContain(`<img src="${appIconImage('proof')}"`)
  expect(card()).not.toContain('prompt-icon-dark')
  applyAppIcon('dynamic')
  expect(card()).toContain('srcSet="./prompt-icon-dark.png"')
  expect(card()).toContain(`<img src="${appTile('dynamic', false)}"`)
})

it('onboarding keeps the standard icon whatever is picked', () => {
  const standard = tile({ onboarding: true })
  expect(standard).toContain(`<img src="${appIconImage('mac-default')}"`)
  expect(standard).not.toContain('<source')
  applyAppIcon('sprout')
  expect(tile({ onboarding: true })).toBe(standard)
})

it('an open card hears a change once, and nothing for the same icon, an unknown value or after it closes', () => {
  tile()
  const [subscribe, current] = vi.mocked(useSyncExternalStore).mock.calls.at(-1)!
  const changed = vi.fn(), off = subscribe(changed)
  applyAppIcon('dusk'); applyAppIcon('dusk')
  expect(changed).toHaveBeenCalledOnce()
  expect(current()).toBe('dusk')
  applyAppIcon('../dock')
  expect(current()).toBe('dynamic')
  expect(changed).toHaveBeenCalledTimes(2)
  off(); applyAppIcon('frost')
  expect(changed).toHaveBeenCalledTimes(2)
})

// A green or red icon next to the purple countdown and time looks like two brands: with those the card's accents go neutral
it('the card drops its purple accents beside a coloured icon, and keeps them with purple, black and white ones', () => {
  expect((['dynamic', ...alternates] as Choice[]).filter(colouredAppIcon)).toEqual(['sprout', 'ribbon'])
  const card = () => renderToStaticMarkup(createElement(PromptCard, { view: cards[0], onAction() {} }))
  expect(card()).not.toContain('data-plain')
  applyAppIcon('tiers')
  expect(card()).not.toContain('data-plain')
  applyAppIcon('ribbon')
  expect(card()).toContain('data-plain="true"')
})

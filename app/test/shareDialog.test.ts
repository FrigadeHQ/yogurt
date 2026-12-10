import { readFileSync } from 'node:fs'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { SharePreview } from '../src/renderer/src/components/SharePreview'
import { ShareDialog, shareDate } from '../src/renderer/src/components/ShareDialog'
import { Tooltip } from '@base-ui/react/tooltip'
import { Menu } from '@base-ui/react/menu'
import type { ShareView } from '../src/shared/sharing'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(), useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn(), useCallback: (fn: unknown) => fn,
}))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers() })

// The same handler fixture as motionInteractions: no browser or Electron process.
function renderer(component: () => ReactNode) {
  const states: unknown[] = [], refs: { current: unknown }[] = []
  return () => {
    let state = 0, ref = 0
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (next: unknown) => void] => {
      const i = state++
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
    })
    vi.mocked(useRef).mockImplementation(initial => refs[ref++] ??= { current: initial })
    vi.mocked(useEffect).mockClear()
    return component()
  }
}
function elements(node: ReactNode): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const el = node as ReactElement<any>
  return [el, ...elements(el.props.children)]
}
const find = (tree: ReactNode, testId: string) => elements(tree).find(el => el.props['data-testid'] === testId)!
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const view = (live = false): ShareView => ({ meetingId: 'note', title: 'Planning', summary: 'Next steps', startedAt: 0, available: true,
  ...(live ? { url: 'https://yogurt.so/s/fictional#key', share: { id: 'fictional', meetingId: 'note', title: 'Planning', startedAt: 0, createdAt: 0, expiresAt: 2_000_000_000_000, status: 'live', transcript: false, meetingDeleted: false } } : {}),
})
async function dialog(value = view(true)) {
  const share = { get: vi.fn(async () => value), copyLink: vi.fn(async () => ({ ...value, copied: true })), create: vi.fn(async () => view(true)), update: vi.fn(async () => value), onChange: () => () => {}, onProgress: () => () => {} }
  vi.stubGlobal('window', { yogurt: { share, platform: 'darwin' } })
  const draw = renderer(() => ShareDialog({ id: 'note', onClose() {} }))
  draw()
  const cleanup = vi.mocked(useEffect).mock.calls[0][0]()
  await settle()
  return { draw, share, cleanup: () => cleanup?.() }
}

it('inherits the app paper and purple mark in both themes, with matching video posters and reduced-motion art', () => {
  const css = readFileSync(new URL('../src/renderer/src/sharing.css', import.meta.url), 'utf8')
  expect(css).not.toMatch(/\.share-stack\s*\{[^}]*--(?:float|ink|heading|written|muted|line):/)
  expect(css).toMatch(/\.share-yogurt-mark\s*\{[^}]*color:var\(--accent\)/)
  for (const reduced of [false, true]) {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
    const tree = renderer(() => SharePreview({ title: 'Planning', startedAt: 0, summary: 'Next steps', transcript: false, working: false }))()
    const media = elements(tree).filter(el => ['video', 'source', 'img'].includes(el.type as string))
    if (reduced) {
      expect(media[0].props).toMatchObject({ media: '(prefers-color-scheme: dark)', srcSet: expect.stringContaining('dark.webp') })
      expect(media[1].props.src).toContain('light.webp')
    } else {
      expect(media.map(el => [el.props.className, el.props.src, el.props.poster])).toEqual([
        ['share-sky share-sky-light', expect.stringContaining('light.webm'), expect.stringContaining('light.webp')],
        ['share-sky share-sky-dark', expect.stringContaining('dark.webm'), expect.stringContaining('dark.webp')],
      ])
    }
  }
})

it('keeps the short URL on focus and copying, with two-second feedback only on the control used', async () => {
  vi.useFakeTimers()
  const c = await dialog()
  const words = (node: ReactNode): string => Array.isArray(node) ? node.map(words).join('') : typeof node === 'string' ? node : node && typeof node === 'object' && 'props' in node ? words((node as ReactElement<any>).props.children) : ''
  try {
    for (const source of ['link', 'button']) {
      const tree = c.draw(), link = find(tree, 'share-url')
      expect(link.type).toBe(Tooltip.Trigger) // Native button supplies focus, Enter and Space.
      expect(link.props.render).toBeUndefined()
      expect(link.props.onFocus).toBeUndefined()
      expect(words(link)).toBe('yogurt.so/s/fictio…')
      find(tree, source === 'link' ? 'share-url' : 'share-action').props.onClick()
      await settle()
      const copied = c.draw()
      expect(words(find(copied, 'share-url'))).toBe('yogurt.so/s/fictio…')
      expect(elements(copied).find(el => el.type === Tooltip.Popup)?.props.children).toBe(source === 'link' ? 'Copied' : 'Click to copy')
      expect(words(find(copied, 'share-action'))).toBe(source === 'button' ? 'Copied' : 'Copy link')
      expect(elements(copied).some(el => el.props.role === 'status' && el.props.children === 'Copied')).toBe(true)
      const stopTimer = vi.mocked(useEffect).mock.calls[1][0]()
      await vi.advanceTimersByTimeAsync(2000)
      const idle = c.draw()
      expect(elements(idle).find(el => el.type === Tooltip.Popup)?.props.children).toBe('Click to copy')
      expect(words(find(idle, 'share-action'))).toBe('Copy link')
      stopTimer?.()
    }
    expect(c.share.copyLink.mock.calls).toEqual([['note'], ['note']])
  } finally { c.cleanup() }
})

it('chooses Transcript from a checked menu before creating and on live links, preserving deleted-note limits', async () => {
  const group = (tree: ReactNode) => elements(tree).filter(el => el.type === Menu.RadioGroup)[1]
  for (const live of [false, true]) {
    const c = await dialog(view(live))
    try {
      expect(find(c.draw(), 'share-transcript').type).toBe(Menu.Trigger)
      expect(group(c.draw()).props.value).toBe('false')
      expect(group(c.draw()).props.children.map((el: ReactElement<any>) => el.props.label)).toEqual(['Included', 'Not included'])
      group(c.draw()).props.onValueChange('true')
      await settle()
      if (live) expect(c.share.update).toHaveBeenCalledExactlyOnceWith('note', { transcript: true })
      else { expect(group(c.draw()).props.value).toBe('true'); expect(c.share.update).not.toHaveBeenCalled() }
    } finally { c.cleanup() }
  }
  const c = await dialog({ ...view(true), available: false })
  try { expect(group(c.draw()).props.children.map((el: ReactElement<any>) => el.props.disabled)).toEqual([true, false]) }
  finally { c.cleanup() }
})

it('shows each expiry from now, refreshing when opened later while retaining the live end date', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T20:00:00Z'))
  const value = view(true), c = await dialog(value)
  const group = () => elements(c.draw()).find(el => el.type === Menu.RadioGroup)!
  try {
    for (const elapsed of [0, 2 * 86_400_000]) {
      vi.setSystemTime(Date.now() + elapsed)
      elements(c.draw()).find(el => el.type === Menu.Root)!.props.onOpenChange(true)
      expect(group().props.children.map((el: ReactElement<any>) => el.props.label)).toEqual([1, 7, 30].map(day => `In ${day} ${day === 1 ? 'day' : 'days'} · ${shareDate(Date.now() + day * 86_400_000)}`))
      expect(elements(c.draw()).find(el => el.type === Menu.Trigger)?.props.children.props.children[0].props.children).toBe(shareDate(value.share!.expiresAt, true))
    }
    group().props.onValueChange('7'); await settle()
    expect(c.share.update).toHaveBeenCalledExactlyOnceWith('note', { days: 7 })
  } finally { c.cleanup() }
})

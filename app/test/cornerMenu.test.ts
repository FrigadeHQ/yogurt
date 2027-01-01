import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Children, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import { CornerMenu } from '../src/renderer/src/components/CornerMenu'
import { cornerLinks, cornerRows, knownRelease, newerRelease } from '../src/renderer/src/components/cornerMenuModel'
import type { UpdateStatus } from '../src/shared/types'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn() }))
const ready: UpdateStatus = { version: '0.3.9', next: '0.3.10', state: 'ready', available: true, on: true }
const go = vi.fn(), shortcuts = vi.fn()
let values: unknown[], cursor: number, tree: ReactNode
function nodes(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(nodes)
  if (!isValidElement<Record<string, any>>(node)) return []
  return [node, ...nodes(node.props.children)]
}
function render(visible = true, section = '/settings', status = ready) {
  cursor = 0
  tree = CornerMenu({ visible, section, release: knownRelease(status), go, shortcuts })
}
const props = (id: string) => nodes(tree).find(n => n.props['data-testid'] === id)?.props
const root = () => nodes(tree).find(n => n.type === Menu.Root)!.props
function mount() { render(); return vi.mocked(useEffect).mock.lastCall![0]() }
beforeEach(() => {
  vi.clearAllMocks(); values = []; cursor = 0
  vi.mocked(useState).mockImplementation(((initial: unknown) => {
    const i = cursor++
    if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial
    return [values[i], (v: unknown) => { values[i] = v }]
  }) as typeof useState)
  vi.mocked(useRef).mockImplementation(((initial: unknown) => {
    const i = cursor++
    return values[i] ??= { current: initial }
  }) as typeof useRef)
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

it('ends with Settings and keeps restart and its dot out of the menu even when ready', () => {
  mount()
  expect(cornerRows).toEqual(['news','github','discord','ios','shortcuts','feedback','divider','shared-links','trash','settings'])
  const rows = nodes(tree).filter(n => n.type === Menu.Item || n.type === Menu.LinkItem || n.type === Menu.Separator)
  expect(rows.map(n => n.type === Menu.Separator ? 'divider' : n.props.label)).toEqual([
    "What's new", 'Star us on GitHub', 'Join Discord', 'iOS and Watch beta', 'Keyboard shortcuts', 'Send feedback',
    'divider', 'Shared links', 'Trash', 'Settings',
  ])
  const items = nodes(tree).filter(n => n.type === Menu.Item || n.type === Menu.LinkItem)
  expect(items.filter(n => n.type === Menu.Item).map(n => n.props['aria-label'])).toEqual(['Keyboard shortcuts', 'Shared links', 'Trash', 'Settings'])
  expect(props('update-restart')).toBeUndefined()
  expect(props('corner-notice-dot')).toBeUndefined()
  expect(props('corner-menu-button')!['aria-description']).toBeUndefined()
  expect(JSON.stringify(tree)).not.toContain('Restart to update')
  const links = items.filter(n => n.type === Menu.LinkItem)
  for (const link of links) {
    const trailing = Children.toArray(link.props.children).slice(2) // after the leading icon and label
    expect(trailing.map(node => isValidElement<{ className: string }>(node) ? node.props.className : node))
      .toEqual(link.props.href === cornerLinks.news ? ['corner-row-dot'] : [])
  }
  expect(nodes(tree).filter(n => n.type === 'kbd').map(n => n.props.children)).toEqual(['⌘/', '⌘3', '⌘,'])
  expect(links.map(n => n.props.href)).toEqual([
    'https://yogurt.so/updates', 'https://github.com/FrigadeHQ/yogurt', 'https://yogurt.so/discord',
    'https://testflight.apple.com/join/hRhjUzfx', 'https://github.com/FrigadeHQ/yogurt/issues/new',
  ])
  expect(props('settings-open')!['aria-current']).toBe('page')
  const focus = vi.fn()
  props('corner-menu-button')!.ref.current = { focus }
  for (const [i, item] of ['settings-open', 'corner-shortcuts'].entries()) {
    root().onOpenChange(true); render()
    props(item)!.onClick(); render()
    expect(root().open).toBe(false)
    expect(props('corner-menu')!.finalFocus).toBe(false)
    root().onOpenChangeComplete(true)
    expect(focus).toHaveBeenCalledTimes(i)
    root().onOpenChangeComplete(false)
    root().onOpenChangeComplete(false)
    expect(focus).toHaveBeenCalledTimes(i + 1)
  }
  expect(go).not.toHaveBeenCalled(); expect(shortcuts).toHaveBeenCalledOnce()
  render(true, '/trash')
  props('settings-open')!.onClick()
  root().onOpenChangeComplete(false)
  expect(go.mock.calls).toEqual([['/settings']])
})

it.each(['shared-links', 'trash'])('opens %s once after menu focus returns and marks the current page', destination => {
  const route = '/' + destination
  const item = () => props('corner-' + destination)!
  const focus = vi.fn()
  mount()
  props('corner-menu-button')!.ref.current = { focus }
  root().onOpenChange(true); render()
  expect(item()['aria-current']).toBeUndefined()
  item().onClick(); render()
  expect(root().open).toBe(false)
  expect(props('corner-menu')!.finalFocus).toBe(false)
  expect(go).not.toHaveBeenCalled()
  root().onOpenChangeComplete(false)
  root().onOpenChangeComplete(false)
  expect(focus).toHaveBeenCalledBefore(go)
  expect(go).toHaveBeenCalledExactlyOnceWith(route)
  root().onOpenChange(true); render(true, route)
  expect(item()['aria-current']).toBe('page')
  item().onClick(); render(true, route)
  root().onOpenChangeComplete(false)
  expect(go).toHaveBeenCalledOnce()
})

it('closes the menu with its sidebar', () => {
  mount(); root().onOpenChange(true); render()
  expect(root().open).toBe(true)
  render(false)
  expect(root().open).toBe(false)
  vi.mocked(useEffect).mock.calls.find(([, deps]) => deps?.[0] === false)![0]()
  render()
  expect(root().open).toBe(false)
})

it('remembers a changelog release across remounts and only flags a newer stable release', async () => {
  expect(newerRelease('0.3.10', '0.3.9')).toBe(true)
  expect(newerRelease('1.0.2+build.4','1.0.2')).toBe(false)
  expect(newerRelease('1.0.0-preview.1')).toBe(false)
  expect(knownRelease({ ...ready, next:'0.2.0' })).toBe('0.3.9')
  mount()
  const news = () => nodes(tree).find(n => n.props.href === cornerLinks.news)!.props
  expect(news()['aria-description']).toBe('New')
  await news().onClick(); values = []; render()
  expect(news()['aria-description']).toBeUndefined()
  render(true, '/settings', { ...ready, next: '0.3.11' })
  expect(news()['aria-description']).toBe('New')
})

it('marks only the news row and keeps it read when the release is installed', async () => {
  const news = () => nodes(tree).find(n => n.props.href === cornerLinks.news)!.props
  const dots = () => nodes(tree).filter(n => n.props.className === 'corner-row-dot')
  mount()
  root().onOpenChange(true); render()
  expect(dots()).toHaveLength(1)
  expect(nodes(news().children)).toContain(dots()[0])
  expect(nodes(news().children).some(n => n.props.children === 'New')).toBe(false)
  await news().onClick(); render()
  expect(dots()).toHaveLength(0)
  render(true, '/settings', { ...ready, version: ready.next!, next: undefined, state: 'latest' })
  expect(dots()).toHaveLength(0)
})

it('enables pointer highlighting on movement or entry completion', () => {
  mount()
  for (const moved of [true, false]) {
    root().onOpenChange(true); render()
    props('corner-menu')!.onPointerMove({ movementX: 0, movementY: 0 }); render()
    expect(root().highlightItemOnHover).toBe(false)
    expect(props('corner-menu')!['data-suppress-hover']).toBe(true)
    if (moved) props('corner-menu')!.onPointerMove({ movementX: 1, movementY: 0 })
    else root().onOpenChangeComplete(true)
    render()
    expect(root().highlightItemOnHover).toBe(true)
    expect(props('corner-menu')!['data-suppress-hover']).toBeUndefined()
    root().onOpenChange(false); render()
  }
})

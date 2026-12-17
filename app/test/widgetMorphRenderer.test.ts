import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useWidgetMorph } from '../src/renderer/src/windows/widgetMorph'
import { NOTCH_HOVER_MARGIN, notchLayout, widgetLayout } from '../src/shared/widgetMorph'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(), useEffect: vi.fn(), useLayoutEffect: vi.fn(), useRef: vi.fn(), useState: vi.fn(),
}))
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })

function mount(open = false, warning = false, area = { x: 0, y: 0, width: 1200, height: 900 }, micOnly = false, notch = false) {
  const layout = notch ? notchLayout({ id: 1, bounds: area }, { displayId: 1, left: 500, right: 685, height: 32 })! : widgetLayout({ x: 500, y: 100, width: 79, height: 42 }, area)
  vi.mocked(useRef).mockImplementation(value => ({ current: value }))
  const setOpen = vi.fn()
  vi.mocked(useState).mockReturnValueOnce([open, setOpen])
  const children = [24, 15].map(width => ({ matches: () => false, getBoundingClientRect: () => ({ width }) }))
  const readout = { children, querySelector: (selector: string) => selector === '.widget-time' ? {} : null }
  const style = { setProperty: vi.fn() }
  const dataset: Record<string, string> = {}
  let painted = notch ? layout.pill : { x: 12, y: 8, width: 79, height: 42 }, running = false
  const readyAtRead: Array<string | undefined> = []
  const card = {
    style, dataset, querySelector: () => readout,
    getBoundingClientRect: () => { readyAtRead.push(dataset.ready); return painted },
    getAnimations: () => running ? [{ playState: 'running' }] : [],
  }
  const widget = { surface: vi.fn(), size: vi.fn(), pressed: vi.fn() }
  vi.stubGlobal('window', { yogurt: { widget } })
  vi.stubGlobal('getComputedStyle', () => ({ borderTopLeftRadius: '12.5px', borderBottomLeftRadius: '12px', maxWidth: '30px' }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(++id, fn); return id })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  const hover = useWidgetMorph({ current: card as unknown as HTMLDivElement }, layout, warning, '04:32', false, micOnly)
  const fit = vi.mocked(useLayoutEffect).mock.lastCall![0]
  const start = vi.mocked(useEffect).mock.lastCall![0]
  return { card, widget, readyAtRead, hover, fit, start, frames, setOpen, layout,
    paint: (width: number, active: boolean) => { painted = { ...painted, width }; running = active },
    tick: (now = 0) => { const [key, fn] = frames.entries().next().value!; frames.delete(key); fn(now) },
  }
}

it('fits the clock and mic at the resting height without changing the saved pill size', () => {
  const m = mount(true, false, undefined, true)
  m.fit()
  expect(m.card.style).toMatchObject({ width: '157px', height: '42px' })
  expect(m.widget.size).not.toHaveBeenCalled()
})

it.each([false, true])('fits the first frame instantly and reserves the full transcript before opening (warning %s)', warning => {
  const m = mount(false, warning)
  m.fit()
  expect(m.readyAtRead[0]).toBeUndefined()
  expect(m.card.dataset.ready).toBe('true')
  expect(m.card.style).toMatchObject({ width: '79px', height: '42px' })
  expect(m.card.style.setProperty).toHaveBeenCalledWith('--preview-width', '338px')
  expect(m.card.style.setProperty).toHaveBeenCalledWith('--preview-height', warning ? '392px' : '336px')
})

it('fits the transcript to a small display instead of forcing the lab dimensions', () => {
  const m = mount(true, true, { x: 0, y: 0, width: 300, height: 300 })
  m.fit()
  expect(m.card.style.setProperty).toHaveBeenCalledWith('--preview-width', '298px')
  expect(m.card.style.setProperty).toHaveBeenCalledWith('--preview-height', '246px')
})

it('publishes painted geometry during a morph, settles without a perpetual frame loop, and cancels on unmount', () => {
  const m = mount(true)
  m.paint(190, true)
  m.fit()
  expect(m.card.style).toMatchObject({ width: '340px' })
  expect(m.widget.surface).toHaveBeenLastCalledWith({ x: 12, y: 8, width: 190, height: 42, radius: 12.5 })
  const cleanup = m.start() as () => void
  m.paint(280, true); m.tick()
  expect(m.widget.surface).toHaveBeenLastCalledWith(expect.objectContaining({ width: 280 }))
  expect(m.frames.size).toBe(1)
  m.paint(340, false); m.tick()
  expect(m.widget.surface).toHaveBeenLastCalledWith(expect.objectContaining({ width: 340 }))
  expect(m.frames.size).toBe(0)
  m.hover.pointer(0, 0)
  expect(m.frames.size).toBe(1)
  cleanup()
  expect(m.frames.size).toBe(0)
})

it('does not ease native drag coordinate compensation or resize the window while pressed', () => {
  const m = mount()
  m.fit(); m.hover.press(); m.fit()
  expect(m.readyAtRead.at(-1)).toBe('false')
  expect(m.card.dataset.ready).toBe('true')
  expect(m.widget.size).not.toHaveBeenCalled()
})

it.each([false, true])('publishes notch height changes without fitting the compact surface to content (open %s)', open => {
  const layout = notchLayout({ id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 } }, { displayId: 1, left: 663, right: 848, height: 32 })!
  vi.mocked(useRef).mockImplementation(value => ({ current: value }))
  vi.mocked(useState).mockReturnValueOnce([open, vi.fn()])
  let height = layout.pill.height, resized = () => {}
  const card = { getBoundingClientRect: () => ({ ...layout.pill, height }) }
  const surface = vi.fn()
  vi.stubGlobal('window', { yogurt: { widget: { surface } } })
  vi.stubGlobal('getComputedStyle', () => ({ borderBottomLeftRadius: '12px' }))
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback } observe() {} disconnect() {} })
  useWidgetMorph({ current: card as unknown as HTMLDivElement }, layout, false, '1:37', false)
  vi.mocked(useLayoutEffect).mock.lastCall![0]()
  expect(surface).toHaveBeenLastCalledWith({ ...layout.pill, height, radius: 12, notch: true })
  height = layout.open.height
  resized()
  expect(surface).toHaveBeenLastCalledWith({ ...layout.pill, height, radius: 12, notch: true })
})

function mountNotch() {
  const m = mount(false, false, undefined, false, true)
  m.fit(); m.start()
  const { pill } = m.layout
  const center = pill.x + pill.width / 2
  const below = pill.y + pill.height + NOTCH_HOVER_MARGIN.below / 2
  return { ...m, pill, center, below }
}

it('opens after a continuous dwell below the notch, even while approaching', () => {
  const { hover, tick, setOpen, center, below } = mountNotch()
  hover.pointer(center, below); tick(0)
  hover.pointer(center, below - 1); tick(119)
  expect(setOpen).not.toHaveBeenCalled()
  tick(120)
  expect(setOpen).toHaveBeenCalledExactlyOnceWith(true)
})

it('cancels a short pass through the margin and starts a fresh dwell on reentry', () => {
  const { hover, tick, setOpen, frames, center, below, pill } = mountNotch()
  hover.pointer(center, below); tick(0)
  hover.pointer(center, below + NOTCH_HOVER_MARGIN.below); tick(119)
  expect(frames.size).toBe(0)
  hover.pointer(pill.x - NOTCH_HOVER_MARGIN.side / 2, pill.height / 2); tick(200)
  tick(319)
  expect(setOpen).not.toHaveBeenCalled()
  tick(320)
  expect(setOpen).toHaveBeenCalledExactlyOnceWith(true)
})

it('bridges the gap under a short panel and cancels closing on return to the margin', () => {
  const { card, layout, hover, tick, setOpen, frames, center, below, pill } = mountNotch()
  hover.pointer(center, below); tick(0)
  hover.pointer(center, pill.height); tick(50)
  expect(setOpen).toHaveBeenCalledExactlyOnceWith(true)
  card.getBoundingClientRect = () => ({ ...layout.open, height: (pill.height + below) / 2 })
  hover.pointer(center, below); tick(100)
  expect(frames.size).toBe(0)
  hover.pointer(-1, -1); tick(200)
  hover.pointer(center, below); tick(679)
  expect(frames.size).toBe(0)
  // The margin stays under the pill, even when the panel grows wider.
  hover.pointer(layout.open.x + layout.open.width / 6, below); tick(800)
  tick(1279)
  expect(setOpen).toHaveBeenCalledTimes(1)
  tick(1280)
  expect(setOpen).toHaveBeenLastCalledWith(false)
})

it('leaves adjacent menu items and the top edge of the side margin alone', () => {
  const { hover, tick, setOpen, frames, pill } = mountNotch()
  for (const x of [pill.x - NOTCH_HOVER_MARGIN.side - 1, pill.x + pill.width + NOTCH_HOVER_MARGIN.side + 1]) {
    hover.pointer(x, pill.height / 2); tick()
    expect(frames.size).toBe(0)
  }
  hover.pointer(pill.x - NOTCH_HOVER_MARGIN.side / 2, pill.y); tick()
  expect(frames.size).toBe(0)
  expect(setOpen).not.toHaveBeenCalled()
})

it('ignores the closed notch top edge, opens on entry, and keeps that edge usable once open', () => {
  const m = mountNotch()
  for (const y of [0, 2, 3.9]) {
    m.hover.pointer(m.center, y); m.tick()
    expect(m.setOpen).not.toHaveBeenCalled()
    expect(m.frames.size).toBe(0)
  }
  m.hover.pointer(m.center, 4); m.tick()
  expect(m.setOpen).toHaveBeenCalledExactlyOnceWith(true)
  m.hover.pointer(m.center, 0); m.tick(1000)
  expect(m.setOpen).toHaveBeenCalledTimes(1)
  expect(m.frames.size).toBe(0)
  m.hover.pointer(-1, -1); m.tick(1100)
  m.tick(1579)
  expect(m.setOpen).toHaveBeenCalledTimes(1)
  m.tick(1580)
  expect(m.setOpen).toHaveBeenLastCalledWith(false)
})

it('opens the notch immediately for keyboard focus, including with the pointer on the top edge', () => {
  const m = mountNotch()
  m.hover.pointer(m.center, 0); m.hover.focus(true); m.tick()
  expect(m.setOpen).toHaveBeenCalledExactlyOnceWith(true)
})

it('keeps the floating pill rest wait when the pointer moves', () => {
  const m = mount()
  m.fit(); m.start()
  const pill = m.card.getBoundingClientRect()
  m.hover.pointer(pill.x + pill.width / 2, pill.y + pill.height + NOTCH_HOVER_MARGIN.below / 2); m.tick()
  expect(m.frames.size).toBe(0)
  expect(m.setOpen).not.toHaveBeenCalled()
  m.hover.pointer(30, 12); m.tick(0)
  m.hover.pointer(31, 12); m.tick(50)
  m.tick(169)
  expect(m.setOpen).not.toHaveBeenCalled()
  m.tick(170)
  expect(m.setOpen).toHaveBeenCalledExactlyOnceWith(true)
})

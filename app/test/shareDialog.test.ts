import { readFileSync } from 'node:fs'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { SharePreview } from '../src/renderer/src/components/SharePreview'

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

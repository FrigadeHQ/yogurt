import { useEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ImportSettings } from '../src/renderer/src/components/GranolaImport'
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(value => [value,vi.fn()]), useEffect: vi.fn() }))
afterEach(() => vi.clearAllMocks())

it('opens Granola for the Import destination', () => {
  const tree = ImportSettings({ reveal:true })
  const [disclosure,panel] = tree.props.children.props.children
  expect(disclosure.props['aria-expanded']).toBe(true)
  expect(panel.props.hidden).toBe(false)
})
it('keeps a hidden search index closed without moving focus', () => {
  const tree = ImportSettings({ reveal:false })
  vi.mocked(useEffect).mock.calls.forEach(([effect]) => effect())
  const [disclosure,panel] = tree.props.children.props.children
  expect(disclosure.props['aria-expanded']).toBe(false)
  expect(panel.props.hidden).toBe(true)
})

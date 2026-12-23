import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { logoLayout } from '../src/shared/companyAvatar'
import { CompanyAvatar } from '../src/renderer/src/components/DirectoryAvatar'

function render(name: string, size: 16 | 20 | 22 | 28 | 36 = 28, domain?: string) {
  const company = { name, picture: null, domains: domain ? [domain] : [] }
  return renderToStaticMarkup(createElement(CompanyAvatar, { company, size }))
}

it('uses a readable pair for two-part names and one initial in compact chips', () => {
  for (const size of [16, 20] as const) expect(render('G-Q', size)).toContain('>G</span>')
  for (const size of [22, 28, 36] as const) expect(render('G-Q', size)).toContain('>GQ</span>')
  expect(render('AC')).toContain('>AC</span>')
  expect(render('Lark')).toContain('>L</span>')
  expect(render('  Änne & Co ')).toContain('>ÄC</span>')
  expect(render('e\u0301lan')).toContain('>E\u0301</span>')
  expect(render('春風')).toContain('>春</span>')
})

it('keeps the tint on rename and gives companies without domains a stable fallback', () => {
  expect(render('Lark', 28, 'lark.example')).toEqual(render('Lake', 28, 'LARK.EXAMPLE'))
  expect(render('Lark', 28, 'lark.example')).not.toEqual(render('Linden', 28, 'linden.example'))
  expect(render('Linden')).toEqual(render('linden'))
})

it('centers visible artwork and preserves its aspect ratio despite uneven transparent padding', () => {
  const data = new Uint8ClampedArray(8 * 4 * 4)
  for (const x of [1, 2]) data.set([42, 98, 222, 255], (8 + x) * 4)
  data.set([255, 255, 255, 3], 0)
  const result = logoLayout(data, 8, 4)!
  expect(result.tint).toBe('rgb(42,98,222)')
  expect(result.width).toBeCloseTo(280)
  expect(result.height).toBeCloseTo(140)
  expect(result.left + result.width * 2 / 8).toBeCloseTo(50)
  expect(result.top + result.height * 1.5 / 4).toBeCloseTo(50)
})

it('leaves full tiles intact, protects low-contrast marks and falls back for transparent images', () => {
  const data = new Uint8ClampedArray(16)
  expect(logoLayout(data, 2, 2)).toBeNull()
  data[3] = 255
  expect(logoLayout(data, 2, 2)?.tone).toBe('dark')
  data.fill(255, 0, 4)
  expect(logoLayout(data, 2, 2)?.tone).toBe('light')
  data.fill(255)
  expect(logoLayout(data, 2, 2)).toMatchObject({ width: 100, height: 100, left: 0, top: 0, tone: 'solid' })
})

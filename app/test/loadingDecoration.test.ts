import { Children, createElement, createRef, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { LoadingContent, loadingDecoration } from '../src/renderer/src/components/LoadingContent'

it('does not share live input refs or label targets with a fading placeholder', () => {
  const ref = createRef<HTMLInputElement>()
  const input = createElement('input', { ref, id: 'name', 'data-testid': 'name-input', defaultValue: 'Alex' })
  const original = createElement('label', { htmlFor: 'name' }, input)
  const copy = Children.toArray(loadingDecoration(original))[0] as ReactElement<{ children: ReactNode }>
  const field = Children.toArray(copy.props.children)[0] as ReactElement<{ ref?: unknown }>
  expect(field.props.ref).toBeNull()
  expect(renderToStaticMarkup(copy)).not.toContain('id=')
  expect(renderToStaticMarkup(copy)).toContain('value="Alex"')
  expect(input.props.ref).toBe(ref)
  expect(input.props.id).toBe('name')
})

it('preserves component data props while removing only decorative DOM identity', () => {
  const Row = ({ id }: { id: string }) => createElement('span', null, id)
  expect(renderToStaticMarkup(createElement('div', null, loadingDecoration(createElement(Row, { id: 'meeting-1' }))))).toContain('meeting-1')
})

it('keeps a single trigger element inside a loading tooltip', () => {
  const Tooltip = ({ children }: { children: ReactElement<{ 'aria-label': string }> }) =>
    createElement('span', null, Children.only(children).props['aria-label'])
  const button = createElement('button', { 'aria-label': 'Ask', 'data-testid': 'ask-send' })
  const form = createElement('form', null, createElement('textarea'), createElement(Tooltip, { children: button }))
  expect(renderToStaticMarkup(loadingDecoration(form))).toContain('<span>Ask</span>')
})

afterEach(() => vi.unstubAllGlobals())

it('shows content that is already there as it is: no placeholder, nothing waiting hidden', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  const page = (pending: boolean) => renderToStaticMarkup(createElement(LoadingContent, { pending, testId: 'loading', skeleton: createElement('i', null, 'placeholder') }, createElement('b', null, 'rows')))
  const loaded = page(false)
  expect(loaded).toContain('<b>rows</b>')
  expect(loaded).toContain('data-loading-phase="ready"')
  expect(loaded).toContain('aria-busy="false"')
  expect(loaded).not.toContain('placeholder')
  expect(loaded).not.toContain('data-testid="loading"')
  // A first load still gets its placeholder.
  const first = page(true)
  expect(first).toContain('placeholder')
  expect(first).not.toContain('rows')
})

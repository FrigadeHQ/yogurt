import { expect, it } from 'vitest'
import { ImportSettings } from '../src/renderer/src/components/GranolaImport'

it('lands directly on one named Granola group with all methods visible', () => {
  const section = ImportSettings(), [heading, methods] = section.props.children
  expect(section.props['aria-labelledby']).toBe(heading.props.id)
  expect(heading.props.children).toBe('Granola')
  expect(heading.props['data-settings-keywords']).toBe('Granola Import Account CSV API key')
  expect(methods).toBeTruthy()
  expect(methods.props.hidden).not.toBe(true)
})

import { titleOnOverflow } from '../src/renderer/src/components/SettingsKit'

it('only gives a native title to clipped text, and removes it when the label fits again', () => {
  const label = { textContent: 'Updates', clientWidth: 100, scrollWidth: 60, title: '', removeAttribute(name: string) { if (name === 'title') this.title = '' } }
  const event = { currentTarget: label as unknown as HTMLElement }
  titleOnOverflow(event)
  expect(label.title).toBe('')
  label.scrollWidth = 160
  titleOnOverflow(event, 'The full label')
  expect(label.title).toBe('The full label')
  label.clientWidth = 200
  titleOnOverflow(event)
  expect(label.title).toBe('')
})

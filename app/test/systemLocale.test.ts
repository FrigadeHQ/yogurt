import { expect, it } from 'vitest'
import { localeTag, regionTag } from '../src/shared/dates'
import { weekStartsOn } from '../src/shared/meetingRail'
import { parseSearchQuery } from '../src/shared/searchQuery'

// #270: English with Hungarian regional settings is "en-US@rg=huzzzz" on macOS, which Intl refuses, so Ask failed
it('turns what macOS reports as the locale into a tag Intl takes', () => {
  expect(localeTag('en-US@rg=huzzzz')).toBe('en-US')
  expect(localeTag('de_DE')).toBe('de-DE')
  expect(localeTag('hu-HU')).toBe('hu-HU')
  expect(localeTag('')).toBeUndefined()
  expect(localeTag('@@@')).toBeUndefined()
  expect(() => parseSearchQuery('what did we decide last week', { locale: localeTag('en-US@rg=huzzzz') })).not.toThrow()
})

it('starts the week as the region set apart from the language does', () => {
  expect(regionTag('en-US@rg=huzzzz')).toBe('en-HU')
  expect(regionTag('en-US@calendar=gregorian;rg=gbzzzz')).toBe('en-GB')
  expect(regionTag('de_DE')).toBe('de-DE')
  expect(regionTag('en-US@calendar=gregorian')).toBe('en-US')
  expect(regionTag('@@@')).toBeUndefined()
  expect(weekStartsOn(regionTag('en-US'))).toBe(0)
  expect(weekStartsOn(regionTag('en-US@rg=huzzzz'))).toBe(1)
})

import { expect, it } from 'vitest'
import { extraBrowserIds } from '../src/main/settings'

it('keeps bundle IDs, trimmed and once each', () => {
  expect(extraBrowserIds({ extraBrowsers: ['com.pauldavis.crest', ' org.example.Orbit ', 'com.pauldavis.crest'] })).toEqual(['com.pauldavis.crest', 'org.example.Orbit'])
})
it('drops anything that is not a bundle ID: it ends up in a helper\'s environment', () => {
  expect(extraBrowserIds({ extraBrowsers: ['', 'crest', 'com.a,com.b', 'com..a', '../x', 'com.a b', 'com.a\nb', 7, null] as string[] })).toEqual([])
})
it('is empty without the setting, or when it is not a list', () => {
  expect(extraBrowserIds({})).toEqual([])
  expect(extraBrowserIds({ extraBrowsers: 'com.pauldavis.crest' } as never)).toEqual([])
})

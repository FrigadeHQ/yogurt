import { describe, expect, it } from 'vitest'
import { addEntry, addTerm, cleanHeardAs, cleanJargon, MAX_HEARD, MAX_TERM, MAX_TERMS, replaceHeard, splitTerm } from '../src/shared/jargon'

describe('personal jargon list', () => {
  it('adds a term trimmed, with inner spaces made single', () => {
    expect(addTerm(['PostHog'], '  SOC   2 ')).toEqual(['PostHog', 'SOC 2'])
  })
  it('never adds a blank or one already there, whatever its case', () => {
    expect(addTerm(['PostHog'], '   ')).toEqual(['PostHog'])
    expect(addTerm(['PostHog'], 'posthog')).toEqual(['PostHog'])
  })
  it('keeps terms short and the list a sensible length', () => {
    expect(addTerm([], 'x'.repeat(200))[0]).toHaveLength(MAX_TERM)
    const full = Array.from({ length: MAX_TERMS }, (_, i) => `t${i}`)
    expect(addTerm(full, 'one more')).toEqual(full)
  })
  it('cleans what was saved: only strings, trimmed, once each, at most the limit', () => {
    expect(cleanJargon(['a', ' A ', 3, null, 'b ', ''])).toEqual(['a', 'b'])
    expect(cleanJargon('nope')).toEqual([])
    expect(cleanJargon(Array.from({ length: MAX_TERMS + 5 }, (_, i) => `t${i}`))).toHaveLength(MAX_TERMS)
  })
})

describe('what a custom word is heard as', () => {
  it('reads "Word = heard, heard" as the word and what it is heard as', () => {
    expect(splitTerm(' Ximena =  jimena, himena ,, ')).toEqual({ term: 'Ximena', heard: ['jimena', 'himena'] })
    expect(splitTerm('PostHog')).toEqual({ term: 'PostHog', heard: [] })
  })
  it('adds the word and what it is heard as, or only the heard text when the word is there', () => {
    const one = addEntry([], {}, 'Ximena = jimena')
    expect(one).toEqual({ list: ['Ximena'], heardAs: { Ximena: ['jimena'] } })
    expect(addEntry(one.list, one.heardAs, 'ximena = himena, Jimena')).toEqual({ list: ['Ximena'], heardAs: { Ximena: ['jimena', 'himena'] } })
  })
  it('gives back the same list and heardAs when nothing is new', () => {
    const list = ['Ximena'], heardAs = { Ximena: ['jimena'] }
    const same = addEntry(list, heardAs, 'Ximena = jimena')
    expect(same.list).toBe(list)
    expect(same.heardAs).toBe(heardAs)
  })
  it('cleans what was saved: only words in the list, spelled as there, never the word itself', () => {
    expect(cleanHeardAs({ ximena: ['jimena', 'Ximena', 3, ' himena '], Gone: ['x'], Siobhan: 'shivon' }, ['Ximena', 'Siobhan'])).toEqual({ Ximena: ['jimena', 'himena'] })
    expect(cleanHeardAs(['x'], ['Ximena'])).toEqual({})
    expect(cleanHeardAs(undefined, ['Ximena'])).toEqual({})
    expect(cleanHeardAs({ Ximena: Array.from({ length: 20 }, (_, i) => `h${i}`) }, ['Ximena']).Ximena).toHaveLength(MAX_HEARD)
  })
  it('keeps an old list of plain words working', () => {
    expect(cleanJargon(['PostHog', 'Ximena'])).toEqual(['PostHog', 'Ximena'])
    expect(cleanHeardAs(undefined, cleanJargon(['PostHog']))).toEqual({})
  })
  it('puts the word back for whole words heard, in any case, split by a space or a hyphen', () => {
    const heardAs = { Ximena: ['jimena', 'hi mena'], Siobhan: ['shivon', 'chevonne'] }
    expect(replaceHeard('Jimena and CHEVONNE met hi-mena', heardAs)).toBe('Ximena and Siobhan met Ximena')
    expect(replaceHeard('jimenas and shivonne', heardAs)).toBe('jimenas and shivonne')
  })
  it('changes a word just put in no further, and keeps the capital a sentence gave a lowercase word', () => {
    expect(replaceHeard('fred met jim', { Jim: ['fred'], Tom: ['jim'] })).toBe('Jim met Tom')
    expect(replaceHeard('Post hog is up', { posthog: ['post hog'] })).toBe('Posthog is up')
  })
  it('leaves the text alone with nothing heard', () => {
    expect(replaceHeard('jimena', {})).toBe('jimena')
  })
})

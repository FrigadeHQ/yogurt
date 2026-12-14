import { describe, expect, it } from 'vitest'
import { applyDictionary, dictionaryError, dictionaryOf } from '../src/shared/dictionary'
import { MAX_TERM, MAX_TERMS } from '../src/shared/jargon'

const entries = [{ word: 'Zimora', heardAs: ['simora', 'seem aura'] }, { word: 'Quillpad', heardAs: ['cool pad'] }]

describe('explicit dictionary spellings', () => {
  it('uses the saved case for any heard case, punctuation and phrases', () => {
    expect(applyDictionary('JIMENA, Himena and jimena.', [{ word: 'Ximena', heardAs: ['jimena', 'himena'] }])).toBe('Ximena, Ximena and Ximena.')
    expect(applyDictionary('SIMORA, Simora and simora’s cool pad. Seem   aura!', entries)).toBe('Zimora, Zimora and Zimora’s Quillpad. Zimora!')
    expect(applyDictionary('LOWER.', [{ word: 'lowercase', heardAs: ['lower'] }])).toBe('lowercase.')
  })
  it('leaves longer words, numbers, combining marks, identifiers and addresses alone', () => {
    const text = 'simoras presimora simora2 simora_note simora\u0301 simora@example.org simora.example.org https://simora'
    expect(applyDictionary(text, entries)).toBe(text.normalize('NFC'))
  })
  it('treats regex punctuation literally and prefers the longest phrase', () => {
    expect(applyDictionary('a+b and a.b', [{ word: 'Sum', heardAs: ['a+b'] }])).toBe('Sum and a.b')
    expect(applyDictionary('cool pad pro and cool pad', [...entries, { word: 'Quillpad Pro', heardAs: ['cool pad pro'] }])).toBe('Quillpad Pro and Quillpad')
  })
  it('matches Unicode words and normalized accents', () => {
    expect(applyDictionary('E\u0301TOILE, نورة.', [{ word: 'Étoile', heardAs: ['étoile'] }, { word: 'نورا', heardAs: ['نورة'] }])).toBe('Étoile, نورا.')
    expect(applyDictionary('ΟΣ, ος.', [{ word: 'Όνομα', heardAs: ['οσ'] }])).toBe('Όνομα, Όνομα.')
  })
  it('protects explicit matches from fuzzy spelling and does not cascade', () => {
    const spell = (text: string) => text.replace(/simora/gi, 'Wrong').replace('typo', 'corrected')
    expect(applyDictionary('simora typo', entries, spell)).toBe('Zimora corrected')
    expect(applyDictionary('one two', [{ word: 'two', heardAs: ['one'] }, { word: 'three', heardAs: ['two'] }])).toBe('two three')
    expect(applyDictionary('typo', [], spell)).toBe('corrected')
  })
  it('leaves words without aliases to the existing spelling rules', () => {
    const dictionary = [...entries, { word: 'lowercase', heardAs: [] }]
    expect(applyDictionary('Lowercase simora', dictionary, text => text)).toBe('Lowercase Zimora')
  })
})

describe('dictionary validation and existing custom words', () => {
  it('keeps existing words without a migration and drops aliases only for removed words', () => {
    expect(dictionaryOf(['Quillpad', 'Zimora'], undefined)).toEqual([{ word: 'Quillpad', heardAs: [] }, { word: 'Zimora', heardAs: [] }])
    expect(dictionaryOf(['Zimora'], [{ from: ' simora ', to: 'zimora' }, { from: 'cool pad', to: 'Quillpad' }, null])).toEqual([{ word: 'Zimora', heardAs: ['simora'] }])
  })
  it('rejects duplicate words and aliases, including collisions with desired spellings', () => {
    expect(dictionaryError(entries)).toBeUndefined()
    expect(dictionaryError([...entries, { word: ' zimora ', heardAs: [] }])).toBe('duplicate')
    expect(dictionaryError([...entries, { word: 'Other', heardAs: ['SIMORA'] }])).toBe('duplicate')
    expect(dictionaryError([{ word: 'one', heardAs: ['two'] }, { word: 'two', heardAs: [] }])).toBe('duplicate')
  })
  it('rejects malformed, blank, oversized or excessive entries without truncation', () => {
    for (const value of [null, {}, [null], [{ word: '', heardAs: [] }], [{ word: 'A', heardAs: [1] }], [{ word: 'A'.repeat(MAX_TERM + 1), heardAs: [] }], [{ word: 'A\u0000', heardAs: [] }]]) expect(dictionaryError(value)).toBe('invalid')
    expect(dictionaryError(Array.from({ length: MAX_TERMS + 1 }, (_, i) => ({ word: `term${i}`, heardAs: [] })))).toBe('full')
    expect(dictionaryError([{ word: 'A', heardAs: Array.from({ length: 11 }, (_, i) => `alias${i}`) }])).toBe('full')
  })
})

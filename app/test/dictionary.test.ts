import { describe, expect, it } from 'vitest'
import { addDictionaryWords, applyDictionary, changeDictionaryReplacement, dictionaryError, dictionaryOf, MAX_HEARD_AS } from '../src/shared/dictionary'
import { MAX_TERM, MAX_TERMS } from '../src/shared/jargon'

const entries = [{ word: 'Zimora', heardAs: ['simora', 'seem aura'] }, { word: 'Quillpad', heardAs: ['cool pad'] }]

describe('adding dictionary words together', () => {
  it('splits before normalizing phrases and skips saved words, aliases and later spellings', () => {
    const saved = [...entries, { word: 'Acme', heardAs: [] }]
    expect(addDictionaryWords(saved, ' acme, E\u0301toile، cool   pad，SOC   2\r\n\nétoile, ZIMORA\nNora, ')).toEqual([
      ...saved, { word: 'Étoile', heardAs: [] }, { word: 'SOC 2', heardAs: [] }, { word: 'Nora', heardAs: [] },
    ])
    expect(addDictionaryWords(saved, 'SIMORA, Quillpad')).toBe('duplicate')
    expect(addDictionaryWords(saved, ' , \n،，')).toBe('invalid')
  })
  it('counts only new words toward capacity and applies the length limit to each word', () => {
    const saved = Array.from({ length: MAX_TERMS - 1 }, (_, i) => ({ word: 'term' + i, heardAs: [] }))
    const word = 'a'.repeat(MAX_TERM)
    expect(addDictionaryWords(saved, 'term0, ' + word + ', ' + word)).toEqual([...saved, { word, heardAs: [] }])
    expect(addDictionaryWords(saved, 'term0, one, two')).toBe('full')
    expect(addDictionaryWords([], 'one, ' + word + 'b')).toBe('invalid')
    expect(saved).toHaveLength(MAX_TERMS - 1)
  })
})

describe('changing one dictionary replacement', () => {
  it('edits a spelling in place and keeps the saved casing and order of its siblings', () => {
    const original = { word: 'Zimora', heardAs: 'simora' }
    const corrected = { word: 'ZIMORA', heardAs: ['zim aura', 'zee mora'] }
    expect(changeDictionaryReplacement(entries, corrected, original)).toEqual([
      { word: 'Zimora', heardAs: ['zim aura', 'zee mora', 'seem aura'] }, entries[1],
    ])
    expect(changeDictionaryReplacement(entries, corrected, { ...original, heardAs: 'missing' })).toBeUndefined()
    expect(entries[0].heardAs).toEqual(['simora', 'seem aura'])
  })
  it('joins existing replacements, leaving plain words and used spellings protected', () => {
    const saved = [...entries, { word: 'Acme', heardAs: [] }]
    const move = (word: string) => changeDictionaryReplacement(saved, { word, heardAs: ['cool pad'] }, { word: 'Quillpad', heardAs: 'cool pad' })
    expect(move('New')).toEqual([entries[0], { word: 'New', heardAs: ['cool pad'] }, saved[2]])
    expect(move('zimora')).toEqual([{ word: 'Zimora', heardAs: ['simora', 'seem aura', 'cool pad'] }, saved[2]])
    expect(dictionaryError(move('Acme'))).toBe('duplicate')
    expect(dictionaryError(move('simora'))).toBe('duplicate')
    expect(dictionaryError(changeDictionaryReplacement(saved, { word: 'Zimora', heardAs: ['SIMORA'] }))).toBe('duplicate')
  })
  it('counts the merged spellings toward the per-word limit even in a full dictionary', () => {
    const saved = Array.from({ length: MAX_TERMS }, (_, i) => ({ word: 'term' + i, heardAs: ['alias' + i] }))
    const heardAs = Array.from({ length: MAX_HEARD_AS - 1 }, (_, i) => 'extra' + i)
    expect(dictionaryError(changeDictionaryReplacement(saved, { word: 'term0', heardAs }))).toBeUndefined()
    expect(dictionaryError(changeDictionaryReplacement(saved, { word: 'term0', heardAs: [...heardAs, 'extra'] }))).toBe('full')
  })
})

describe('explicit dictionary spellings', () => {
  it('restores and applies the last of 5,000 aliases with the same case, boundary and phrase rules', () => {
    const words = Array.from({ length: 500 }, (_, i) => 'Name' + i)
    const aliases = words.flatMap(to => Array.from({ length: 10 }, (_, i) => ({ from: to + ' alias ' + i, to })))
    aliases[0].from = 'οσ'
    aliases[1].from = 'seem'
    aliases[4999].from = 'seem aura'
    const saved = dictionaryOf(words, aliases)
    expect(dictionaryError(saved)).toBeUndefined()
    expect(saved.flatMap(e => e.heardAs)).toHaveLength(5000)
    expect(applyDictionary('ΟΣ, ος. SEEM   aura, seem and seem@example.org.', saved)).toBe('Name0, Name0. Name499, Name0 and seem@example.org.')
    expect(applyDictionary('Name499', saved, s => s.toLowerCase())).toBe('Name499')
  })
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

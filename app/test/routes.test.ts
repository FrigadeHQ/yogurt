import { describe, expect, it } from 'vitest'
import { COHERE_LANGUAGES, codeOf, engineFor, ROUTES } from '../src/main/asr/routes'
import { PARAKEET_LANGUAGES } from '../src/main/asr/parakeet'

describe('the routing table', () => {
  it('sends the 14 languages of Cohere Transcribe 2 Nano to it first', () => {
    expect([...COHERE_LANGUAGES].sort()).toEqual(['ar', 'de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'vi', 'zh'])
  })
  it('falls back to Parakeet where Parakeet covers the language, then whisper, which ends every list', () => {
    expect(ROUTES.es).toEqual(['cohere', 'parakeet', 'whisper'])
    expect(ROUTES.ja).toEqual(['cohere', 'whisper'])
    for (const [code, engines] of Object.entries(ROUTES)) {
      expect(engines.at(-1), code).toBe('whisper')
      expect(engines.includes('parakeet'), code).toBe(code in PARAKEET_LANGUAGES)
    }
  })
  it('sends English to Cohere too, Parakeet next: Cohere was more accurate on English in our eval', () => {
    expect(ROUTES.en).toEqual(['cohere', 'parakeet', 'whisper'])
  })
  it('gives every European language only Parakeet covers to Parakeet', () => {
    for (const code of ['bg', 'hr', 'cs', 'da', 'et', 'fi', 'hu', 'lv', 'lt', 'mt', 'sk', 'sl', 'sv', 'ru', 'uk', 'ro']) expect(ROUTES[code], code).toEqual(['parakeet', 'whisper'])
  })
})

describe('a language as a code', () => {
  it('reads codes, locales and the names whisper gives its guesses', () => {
    expect(codeOf('es')).toBe('es')
    expect(codeOf('ES')).toBe('es')
    expect(codeOf('pt-BR')).toBe('pt')
    expect(codeOf('spanish')).toBe('es')
    expect(codeOf('Japanese')).toBe('ja')
    expect(codeOf('slovenian')).toBe('sl')
    expect(codeOf('auto')).toBeNull()
    expect(codeOf(undefined)).toBeNull()
  })
})

describe('who reads a track', () => {
  it('Cohere for its languages once it is there, whether picked or heard', () => {
    expect(engineFor({ parakeet: true, cohere: true, language: 'es' })).toMatchObject({ engine: 'cohere', why: expect.stringContaining('es') })
    expect(engineFor({ parakeet: true, cohere: true, language: 'dutch' }).engine).toBe('cohere')
    expect(engineFor({ parakeet: false, cohere: true, language: 'ja' }).engine).toBe('cohere')
  })
  it('until Cohere is there, today\'s reader: Parakeet where it covers the language, whisper otherwise', () => {
    expect(engineFor({ parakeet: true, cohere: false, language: 'es' }).engine).toBe('parakeet')
    expect(engineFor({ parakeet: true, cohere: false, language: 'ja' }).engine).toBe('whisper')
  })
  it('the next one in the table when Cohere is skipped for a chunk or the track', () => {
    expect(engineFor({ parakeet: true, cohere: true, language: 'de', skip: 'cohere' }).engine).toBe('parakeet')
    expect(engineFor({ parakeet: true, cohere: true, language: 'ko', skip: 'cohere' }).engine).toBe('whisper')
  })
  it('the languages only Parakeet covers never go to Cohere', () => {
    expect(engineFor({ parakeet: true, cohere: true, language: 'swedish' }).engine).toBe('parakeet')
    expect(engineFor({ parakeet: true, cohere: true, language: 'hindi' }).engine).toBe('whisper')
  })
  it('whisper while the language is not known', () => {
    expect(engineFor({ parakeet: true, cohere: true }).engine).toBe('whisper')
  })
})

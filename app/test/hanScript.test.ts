import { afterEach, describe, expect, it } from 'vitest'
import { inChineseScript } from '../src/main/asr/hanScript'
import { notesLanguageName } from '../src/main/notes/enhance'
import { setLanguage } from '../src/shared/i18n'

describe('Chinese in one script (#494)', () => {
  afterEach(() => setLanguage('en'))

  it('writes a mixed line in Simplified, or Traditional for a Traditional Chinese interface', () => {
    expect(inChineseScript('我們今天開會討论这个问题', 'zh-CN')).toBe('我们今天开会讨论这个问题')
    expect(inChineseScript('我們今天開會討论这个问题', 'en')).toBe('我们今天开会讨论这个问题')
    expect(inChineseScript('我們今天開會討论这个问题', 'zh-TW')).toBe('我們今天開會討論這個問題')
  })

  it('leaves Japanese and lines with no Chinese characters alone', () => {
    expect(inChineseScript('会議の時間です', 'zh-CN')).toBe('会議の時間です')
    expect(inChineseScript('OK, let’s start', 'zh-CN')).toBe('OK, let’s start')
  })

  it('tells the notes model which script to write', () => {
    expect(notesLanguageName('zh')).toBe('Simplified Chinese')
    expect(notesLanguageName('chinese')).toBe('Simplified Chinese')
    setLanguage('zh-TW')
    expect(notesLanguageName('zh')).toBe('Traditional Chinese')
    expect(notesLanguageName('es')).toBe('Spanish')
  })
})

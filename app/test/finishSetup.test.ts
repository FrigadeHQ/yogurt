import { afterEach, expect, it } from 'vitest'
import { PERMISSION_KINDS } from '../src/main/permissions'
import { LOCALES, setLanguage } from '../src/shared/i18n'
import { finishSetupReason } from '../src/renderer/src/permissionCopy'

afterEach(() => setLanguage('en'))

it('keeps translated permission reasons concise without forced line breaks', () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    for (const kind of PERMISSION_KINDS) {
      const text = finishSetupReason(kind)
      const limit = /^(ja|ko|zh)/.test(id) ? 20 : kind === 'notifications' || kind === 'calendar' ? 51 : 45
      const length = [...new Intl.Segmenter(id, { granularity: 'grapheme' }).segment(text)].length
      expect(text, `${id}/${kind}`).not.toMatch(/[\n\r]/)
      expect(length, `${id}/${kind}: ${text}`).toBeLessThanOrEqual(limit)
    }
  }
})

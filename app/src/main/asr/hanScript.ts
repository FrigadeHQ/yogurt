import * as OpenCC from 'opencc-js'

// whisper writes Mandarin in Traditional or Simplified characters, sometimes both in one line (#494)
const toSimplified = OpenCC.Converter({ from: 'tw', to: 'cn' })
const toTraditional = OpenCC.Converter({ from: 'cn', to: 'tw' })

/** Taiwan's script for a Traditional Chinese interface, Simplified for every other */
export const chineseScript = (ui: string): 'Simplified' | 'Traditional' => (ui === 'zh-TW' ? 'Traditional' : 'Simplified')

/** a Chinese line in one script; Japanese (it has kana) and lines with no Chinese characters stay as they are */
export function inChineseScript(text: string, ui: string): string {
  if (!/\p{Script=Han}/u.test(text) || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return text
  return chineseScript(ui) === 'Traditional' ? toTraditional(text) : toSimplified(text)
}

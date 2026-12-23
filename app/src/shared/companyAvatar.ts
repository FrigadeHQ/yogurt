// Paired inks keep the same hue across appearances.
const inks = [
  ['#23628d', '#95cafa'], ['#24705e', '#86d6be'], ['#835298', '#d1a7e8'], ['#a35536', '#f4b28e'],
  ['#5954a8', '#b7b1ff'], ['#805d0a', '#e8c475'], ['#99506b', '#eca1bf'], ['#537036', '#afcf88'],
]
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const first = (word: string) => graphemes.segment(word)[Symbol.iterator]().next().value?.segment ?? ''

export function companyLetters(name: string, domain: string | undefined, size: number) {
  const label = name.trim()
  let hash = 5381
  for (const char of (domain || label).toLowerCase()) hash = Math.imul(hash, 33) ^ char.codePointAt(0)!
  const index = (Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0) % inks.length
  const [light, dark] = inks[index]
  const words = label.split(/[^\p{Letter}\p{Number}\p{Mark}]+/u).filter(Boolean)
  const pair = /^\p{Lu}{2}$/u.test(label) ? label : first(words[0] || label) + first(words[1] ?? '')
  const letters = Array.from(graphemes.segment(pair.toLocaleUpperCase()), s => s.segment).slice(0, size < 22 ? 1 : 2)
  return { light, dark, text: letters.join(''), double: letters.length === 2 }
}

// Center the visible mark, including on icons whose transparent margins are uneven.
// The offsets are image coordinates, independent of the text direction.
export function logoLayout(data: Uint8ClampedArray, w: number, h: number) {
  let x0 = w, y0 = h, x1 = 0, y1 = 0, r = 0, g = 0, b = 0, weight = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, alpha = data[i + 3] / 255
    if (alpha < 0.14) continue
    x0 = Math.min(x0, x); y0 = Math.min(y0, y)
    x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1)
    r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha
    weight += alpha
  }
  if (!weight) return null
  const rgb = [r, g, b].map(value => Math.round(value / weight))
  const luma = (0.213 * rgb[0] + 0.715 * rgb[1] + 0.072 * rgb[2]) / 255
  const solid = weight > 0.9 * w * h && Math.min(w, h) > 0.92 * Math.max(w, h)
  const scale = (solid ? 100 : 70) / Math.max(x1 - x0, y1 - y0)
  return {
    tint: 'rgb(' + rgb.join(',') + ')',
    tone: solid ? 'solid' : luma < 0.36 ? 'dark' : luma > 0.77 ? 'light' : 'color',
    width: w * scale, height: h * scale, left: 50 - (x0 + x1) * scale / 2, top: 50 - (y0 + y1) * scale / 2,
  }
}

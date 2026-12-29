import { describe, expect, it } from 'vitest'
import { docToMd, mdToDoc, type PMNode } from '../src/shared/markdown'

const roundTrip = (md: string) => docToMd(mdToDoc(md))
const p = (text: string): PMNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const para = (text: string): PMNode => ({ type: 'doc', content: [p(text)] })
const docRoundTrip = (doc: PMNode) => mdToDoc(docToMd(doc))

describe('markdown', () => {
  it('turns <mine> lines into a marked span', () => {
    const doc = mdToDoc('- <mine>Ship on Tuesday</mine> after review')
    const item = doc.content![0].content![0].content![0]
    expect(item.content).toEqual([
      { type: 'text', text: 'Ship on Tuesday', marks: [{ type: 'mine' }] },
      { type: 'text', text: ' after review' },
    ])
  })
  it('reads headings, nested bullets, numbered lists, bold, italic and links', () => {
    const doc = mdToDoc('## Plan\n- **Maya:** send it\n  - *soon*, see [doc](https://x.io)\n1. first')
    expect(doc.content!.map((n) => n.type)).toEqual(['heading', 'bulletList', 'orderedList'])
    expect(doc.content![0].attrs).toEqual({ level: 2 })
    const first = doc.content![1].content![0]
    expect(first.content![0].content![0]).toEqual({ type: 'text', text: 'Maya:', marks: [{ type: 'bold' }] })
    const nested = first.content![1]
    expect(nested.type).toBe('bulletList')
    expect(nested.content![0].content![0].content).toEqual([
      { type: 'text', text: 'soon', marks: [{ type: 'italic' }] },
      { type: 'text', text: ', see ' },
      { type: 'text', text: 'doc', marks: [{ type: 'link', attrs: { href: 'https://x.io' } }] },
    ])
  })
  it('round-trips what it reads', () => {
    for (const md of [
      '## Plan\n- **Maya:** send it\n  - *soon*, see [doc](https://x.io)\n- <mine>my **own** line</mine>',
      'one line\nanother line',
      '# Big\n1. first\n2. second\n   - inner',
      '',
    ]) expect(roundTrip(md)).toBe(md)
  })
  it('keeps a snake_case word as typed', () => {
    expect(docRoundTrip(para('call send_email now'))).toEqual(para('call send_email now'))
  })
  it('keeps combined bold and italic formatting when saved and reopened', () => {
    for (const md of ['***both***', '**bold *both***', '***both* bold**', '*italic **both** italic*', '- ***both***', '[***both***](https://example.com)']) {
      expect(roundTrip(md)).toBe(md)
    }
    expect(mdToDoc('***both***').content![0].content).toEqual([
      { type: 'text', text: 'both', marks: [{ type: 'bold' }, { type: 'italic' }] },
    ])
  })
  it('preserves adjoining and overlapping bold/italic selections through saving', () => {
    const sets = [[], [{ type: 'bold' }], [{ type: 'italic' }], [{ type: 'bold' }, { type: 'italic' }]] as const
    const characters = (doc: PMNode) => doc.content!.flatMap(p => p.content ?? []).flatMap(n =>
      [...(n.text ?? '')].map(char => [char, (n.marks ?? []).map(m => m.type).sort().join(',')]))
    for (const a of sets) for (const b of sets) for (const c of sets) {
      const doc: PMNode = { type: 'doc', content: [{ type: 'paragraph', content: [a, b, c].map((marks, i) =>
        ({ type: 'text', text: ['one', 'two', 'three'][i], marks: [...marks] })) }] }
      expect(characters(docRoundTrip(doc))).toEqual(characters(doc))
    }
  })
  // their own notes come back exactly as typed: what looks like Markdown in plain text is escaped
  for (const text of ['2*3*4', 'a <mine>tag</mine> typed', '1) item', '# not a heading', '- not a bullet', 'back\\slash \\*', '[not](a link)', 'x_y_z and _a_']) {
    it(`keeps typed text "${text}" as typed`, () => {
      const doc = para(text)
      const md = docToMd(doc)
      expect(mdToDoc(md)).toEqual(doc)
      // and saving again changes nothing
      expect(docToMd(mdToDoc(md))).toBe(md)
    })
  }
  it('keeps a line break, in a paragraph and in a list item', () => {
    const lines = (...texts: string[]): PMNode => ({ type: 'paragraph', content: texts.flatMap((text, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(text ? [{ type: 'text', text }] : [])]) })
    const item = (...content: PMNode[]): PMNode => ({ type: 'listItem', content })
    const nested: PMNode = { type: 'orderedList', attrs: { start: 1 }, content: [item(lines('in', 'side'))] }
    for (const content of [
      [lines('one', 'two'), p('three')],
      [lines('one', '', 'three')],
      [lines('one', '- not a bullet', '# not a heading', '1. not a number')],
      [{ type: 'bulletList', content: [item(lines('one', 'two'), nested), item(p('next'))] }],
    ]) {
      const doc: PMNode = { type: 'doc', content }
      expect(mdToDoc(docToMd(doc), { breaks: true })).toEqual(doc)
    }
    const bold = [{ type: 'bold' as const }]
    const marked: PMNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: bold }, { type: 'hardBreak', marks: bold }, { type: 'text', text: 'b' }] }] }
    expect(docToMd(marked)).toBe('**a**  \nb')
    // nothing to see after the last line, and one-line blocks stay on one line
    expect(docToMd({ type: 'doc', content: [lines('one', ''), p('two')] })).toBe('one\ntwo')
    expect(docToMd({ type: 'doc', content: [{ ...lines('one', 'two'), type: 'heading', attrs: { level: 2 } }] })).toBe('## one two')
  })
  it('does not take the end of a paragraph for a line break', () => {
    expect(mdToDoc(docToMd({ type: 'doc', content: [p('one   '), p('two')] }), { breaks: true }).content).toHaveLength(2)
    const item: PMNode = { type: 'bulletList', content: [{ type: 'listItem', content: [p('one   ')] }] }
    expect(mdToDoc(docToMd({ type: 'doc', content: [item, p('two')] }), { breaks: true }).content).toHaveLength(2)
    for (const next of ['', '- item', '## Heading']) expect(mdToDoc(`one  \n${next}`, { breaks: true }).content).toHaveLength(2)
    expect(mdToDoc('one  \n| a | b |\n| --- | --- |', { breaks: true, tables: true }).content!.map(b => b.type)).toEqual(['paragraph', 'table'])
    // only where breaks are asked for
    expect(mdToDoc('one  \ntwo').content).toHaveLength(2)
  })
  it('keeps bold and italic when the space beside the word has the mark too', () => {
    const doc = (...content: PMNode[]): PMNode => ({ type: 'doc', content: [{ type: 'paragraph', content }] })
    for (const [type, mark] of [['italic', '*'], ['bold', '**']] as const) {
      const md = docToMd(doc({ type: 'text', text: 'ask' }, { type: 'text', text: ' Priya ', marks: [{ type }] }, { type: 'text', text: 'today' }))
      expect(md).toBe(`ask ${mark}Priya${mark} today`)
      expect(mdToDoc(md).content![0].content![1]).toEqual({ type: 'text', text: 'Priya', marks: [{ type }] })
    }
    expect(docToMd(doc({ type: 'text', text: 'b ', marks: [{ type: 'bold' }, { type: 'italic' }] }, { type: 'text', text: 'c', marks: [{ type: 'bold' }] }))).toBe('***b* c**')
  })
  it('keeps the whole address of a link with brackets in it', () => {
    for (const href of ['https://en.wikipedia.org/wiki/Mercury_(planet)', 'https://x.io/a_(b_(c))', 'https://x.io/a)b', 'https://x.io/(a', 'https://x.io/a)(b', 'https://x.io/a\\(b)\\']) {
      const doc: PMNode = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'see (' }, { type: 'text', text: 'this', marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ') now' }] }] }
      expect(docRoundTrip(doc)).toEqual(doc)
    }
    // notes saved before keep their link
    expect(mdToDoc('[a](https://x.io/b_(c))').content![0].content).toEqual([{ type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href: 'https://x.io/b_(c)' } }] }])
  })
  it('keeps an empty item in the middle of a list', () => {
    for (const md of ['- a\n- \n- b', '1. a\n2. \n3. b', '- a\n  - \n- b', '- a\n- ']) {
      expect(mdToDoc(md).content).toHaveLength(1)
      expect(roundTrip(md)).toBe(md)
    }
  })
  it('keeps blank lines between paragraphs', () => {
    const doc = { type: 'doc', content: [p('one'), { type: 'paragraph' }, { type: 'paragraph' }, p('two'), { type: 'paragraph' }] }
    expect(mdToDoc(docToMd(doc))).toEqual(doc)
    expect(docToMd(doc)).toBe('one\n\n\ntwo\n')
  })
  it.each([1, 2, 3])('preserves a cleared level %s heading without turning its marker into text', level => {
    const doc: PMNode = { type: 'doc', content: [{ type: 'heading', attrs: { level } }] }
    expect(docRoundTrip(doc)).toEqual(doc)
    expect(docRoundTrip(para('#'.repeat(level)))).toEqual(para('#'.repeat(level)))
  })
  it('holds an unfinished list marker until its text arrives, without changing saved literal text', () => {
    for (const marker of ['-', '*', '+', '1.', '2)', '  -']) {
      const md = `Plan\n${marker}`
      expect(mdToDoc(md, { streaming: true })).toEqual(mdToDoc('Plan'))
      expect(JSON.stringify(mdToDoc(md))).toContain(marker.trim())
      expect(mdToDoc(`${md} Send it`, { streaming: true }).content!.at(-1)!.type).toMatch(/List$/)
    }
    expect(mdToDoc('Plan\n-\nDone', { streaming: true }).content).toHaveLength(3)
  })
  it('while streaming, opens no empty block for a blank line or a bare heading marker', () => {
    for (const tail of ['\n', '\n\n', ' ', '\n\n#', '\n\n## ', '\n###'])
      expect(mdToDoc(`Plan${tail}`, { streaming: true })).toEqual(mdToDoc('Plan'))
    expect(mdToDoc('Plan\n\n## Next', { streaming: true }).content!.at(-1)!.type).toBe('heading')
    expect(mdToDoc('Plan\n\n')).not.toEqual(mdToDoc('Plan'))
  })
  it('while streaming, a block at the end with no text yet waits for its text', () => {
    for (const tail of ['\n- **', '\n## **', '\n- [', '\n- <mi'])
      expect(mdToDoc(`Plan${tail}`, { streaming: true })).toEqual(mdToDoc('Plan'))
    expect(mdToDoc('- one\n  - **', { streaming: true })).toEqual(mdToDoc('- one'))
    expect(mdToDoc('- one\n- **Chr', { streaming: true }).content![0].content).toHaveLength(2)
    expect(mdToDoc('**', { streaming: true })).toEqual(mdToDoc(''))
  })

  it('while streaming, a mark still open runs to the end and a half-written tag is hidden', () => {
    const doc = mdToDoc('- **Maya', { streaming: true })
    expect(doc.content![0].content![0].content![0].content).toEqual([{ type: 'text', text: 'Maya', marks: [{ type: 'bold' }] }])
    const doc2 = mdToDoc('- done <mi', { streaming: true })
    expect(doc2.content![0].content![0].content![0].content).toEqual([{ type: 'text', text: 'done ' }])
  })
})

it('opts into literal inline code for answer previews, leaving editor parsing unchanged', () => {
  const md = 'Use `a * b` and ``a`b``.'
  const doc = mdToDoc(md, { inlineCode: true })
  expect(doc.content![0].content).toContainEqual({ type: 'text', text: 'a * b', marks: [{ type: 'code' }] })
  expect(docToMd(doc)).toBe(md)
  expect(JSON.stringify(mdToDoc(md))).not.toContain('"type":"code"')
  expect(mdToDoc('Use `send', { inlineCode: true, streaming: true }).content![0].content!.at(-1)).toMatchObject({ text: 'send', marks: [{ type: 'code' }] })
})

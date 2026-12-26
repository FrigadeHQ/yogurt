import { describe, expect, it } from 'vitest'
import { outline, stitchNotes } from '../src/main/notes/stitch'

describe('stitchNotes', () => {
  it('joins the parts in order and lets a topic that comes back continue its section', () => {
    const md = stitchNotes([
      '### Pricing\n- Pro plan goes to $29\n### Hiring\n- Two backend roles',
      '### Launch\n- Beta in week six\n### pricing\n- Annual discount is 10%',
    ])
    expect(md).toBe('## Pricing\n- Pro plan goes to $29\n- Annual discount is 10%\n## Hiring\n- Two backend roles\n## Launch\n- Beta in week six')
  })

  it('gathers every part\'s next steps into one last section', () => {
    const md = stitchNotes([
      '### Pricing\n- Pro plan goes to $29\n### Next steps\n- **Priya:** post the roles, by Friday',
      '### Launch\n- Beta in week six\n### Action items\n- **Marcus:** finish the pen test',
    ])
    expect(md.endsWith('## Next steps\n- **Priya:** post the roles, by Friday\n- **Marcus:** finish the pen test')).toBe(true)
    expect(md.match(/^## Next steps$/gm)).toHaveLength(1)
  })

  it('keeps a line that has no heading, and a point a part repeats only once', () => {
    const md = stitchNotes(['- Loose point\n### A\n- one', '### A\n- one\n- two'])
    expect(md).toBe('## Notes\n- Loose point\n## A\n- one\n- two')
  })

  it('is empty when there is nothing', () => {
    expect(stitchNotes([])).toBe('')
  })
})

describe('outline', () => {
  it('keeps the headings with their first points, cut to a size', () => {
    const md = '## A\n- 1\n- 2\n- 3\n## B\n- 4'
    expect(outline(md)).toBe('## A\n- 1\n- 2\n## B\n- 4')
    expect(outline(md, 10)).toBe('## A\n- 1\n- 2'.slice(0, 10).replace(/\n[^\n]*$/, ''))
  })
})

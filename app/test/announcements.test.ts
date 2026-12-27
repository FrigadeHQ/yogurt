import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { AnnouncementCard, ImportAnnouncementArt, admitAnnouncements } from '../src/renderer/src/components/Announcements'
import { LOCALES, setLanguage } from '../src/shared/i18n'

it('uses an always-visible named dismiss, visual and translated import action in every locale', () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const html = renderToStaticMarkup(createElement(AnnouncementCard, { item: { id: 'granola', title: 'Granola', body: 'Body', action: 'Import', art: createElement(ImportAnnouncementArt), open() {}, dismiss() {} }, dismiss() {} }))
    expect(html).toContain('announcement-art')
    expect(html).toContain('announcement-dismiss')
    expect(html).not.toContain('Dismiss {title}')
    const table = JSON.parse(readFileSync(new URL(`../src/shared/locales/${id}.json`, import.meta.url), 'utf8'))
    for (const key of ['Use Granola?', 'Announcements', 'Dismiss {title}', 'Import now']) expect(table[key]).toBeTruthy()
    expect(table['Dismiss {title}']).toContain('{title}')
  }
  setLanguage('en')
})
it('keeps announcements in the workspace and covers them while setup is open', () => {
  const read = (name: string) => readFileSync(new URL('../src/renderer/src/' + name, import.meta.url), 'utf8')
  expect(read('screens/Home.tsx')).not.toContain('GranolaPrompt')
  expect(read('components/Workspace.tsx')).toContain('<Announcements')
  expect(read('components/FinishSetup.tsx')).toContain('onOpenChange?.(open && items.length > 0)')
})

it('admits only two IDs per session and never refills from overflow after dismissal or eligibility changes', () => {
  const note = vi.spyOn(console, 'info').mockImplementation(() => {})
  const admitted = new Set<string>(), dropped = new Set<string>()
  const cards = ['real', 'media', 'plain', 'compact'].map(id => ({ id, title:id, body:'Body', action:'Open', open() {}, dismiss() {} }))
  expect(admitAnnouncements(admitted, dropped, cards).map(card => card.id)).toEqual(['real','media'])
  expect(admitAnnouncements(admitted, dropped, cards.slice(1)).map(card => card.id)).toEqual(['media'])
  expect(admitAnnouncements(admitted, dropped, cards.slice(2))).toEqual([])
  expect(note).toHaveBeenCalledTimes(2)
  note.mockRestore()
})
function buttons(node: ReactNode): ReactElement<{ onClick(): void; 'aria-label'?: string }>[] {
  if (!isValidElement<{ children?: ReactNode }>(node)) return []
  if (node.type === 'button') return [node as ReactElement<{ onClick(): void; 'aria-label'?: string }>]
  return Children.toArray(node.props.children).flatMap(buttons)
}
it.each(['illustration', 'media', 'plain', 'compact'] as const)('keeps the benefit readable and action separate from dismissal in %s', layout => {
  const open = vi.fn(), dismiss = vi.fn(), savedDismiss = vi.fn()
  const card = AnnouncementCard({ item: { id: layout, layout, title: 'Title', body: 'Body', action: 'Open', art: 'Artwork', open, dismiss: savedDismiss }, dismiss })
  const html = renderToStaticMarkup(card)
  expect(html).toContain('<p>Body</p>')
  const controls = buttons(card)
  expect(controls).toHaveLength(layout === 'media' ? 3 : 2)
  const close = controls.at(-1)!
  expect(close.props['aria-label']).toBe('Dismiss Title')
  for (const action of controls.slice(0, -1)) action.props.onClick()
  expect(open).toHaveBeenCalledTimes(controls.length - 1)
  expect(dismiss).not.toHaveBeenCalled()
  close.props.onClick()
  expect(dismiss).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledTimes(controls.length - 1)
  expect(savedDismiss).not.toHaveBeenCalled()
})

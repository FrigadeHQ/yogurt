import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactNode, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Checkbox } from '../src/renderer/src/components/Checkbox'
import { AddMeetingsDialog } from '../src/renderer/src/components/AddMeetingsDialog'
import type { Folder, FolderMeetingChoice } from '../src/shared/types'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], i: 0, load: () => {} }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const i = hooks.i++
    if (!(i in hooks.values)) hooks.values[i] = initial
    return [hooks.values[i], (v: unknown) => { hooks.values[i] = typeof v === 'function' ? v(hooks.values[i]) : v }]
  },
  useRef(initial: unknown) { const i = hooks.i++; return hooks.values[i] ??= { current: initial } },
  useMemo: (read: () => unknown) => read(),
  useEffect: (load: () => void) => { hooks.load = load },
}))
type Element = ReactElement<Record<string, unknown>>
function controls(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(controls)
  return isValidElement<Record<string, unknown>>(node) ? [node, ...controls(node.props.children as ReactNode)] : []
}
const folder: Folder = { id: 'f', name: 'Reviews', color: 'violet', icon: 'folder', createdAt: 0, count: 0 }
const render = (initialChosen = new Set<string>(), onDone = vi.fn()) => { hooks.i = 0; return AddMeetingsDialog({ folder, initialChosen, onDone }) }
const change = (el: Element, target: object) => (el.props.onChange as (e: { target: object }) => void)({ target })
afterEach(() => { vi.unstubAllGlobals(); hooks.values = [] })

it('keeps selections across searches and a failed save, and skips meetings already filed', async () => {
  let rows: FolderMeetingChoice[] = []
  const addMany = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const onChange = () => () => {}
  vi.stubGlobal('window', { yogurt: { folders: { meetingChoices: async () => rows, addMany, onChange }, meetings: { onChange } } })
  const choices = () => controls(render()).filter(el => el.type === Checkbox)
  const search = () => controls(render()).find(el => el.props['data-dialog-focus'])!
  const confirm = () => controls(render()).find(el => el.type === 'button' && el.props.className === 'modal-button primary')!
  const refresh = async () => { render(); hooks.load(); await Promise.resolve() }
  const save = async () => { (confirm().props.onClick as () => void)(); await Promise.resolve() }
  await refresh()
  expect(render().props.title).toBe('Add meetings to Reviews')
  expect(choices()).toHaveLength(0)
  expect(confirm().props.disabled).toBe(true)
  rows = [{ id: '0', title: 'A'.repeat(200), startedAt: 0, inFolder: true }]
  await refresh()
  expect(choices()).toHaveLength(0)
  expect(controls(render()).find(el => el.props.role === 'status')!.props.children).toBe('No meetings to add')
  rows.push(...Array.from({ length: 199 }, (_, i) => ({ id: String(199 - i), title: 'Review ' + (199 - i), startedAt: 199 - i, inFolder: false })))
  await refresh()
  expect(choices()).toHaveLength(12)
  expect(choices().every(el => !el.props.checked && !el.props.disabled)).toBe(true)
  expect(choices().filter(el => el.props.tabIndex === 0)).toHaveLength(1)
  const order = () => controls(render()).filter(el => el.props.className === 'folder-meeting-choice').map(el => el.key)
  const recent = Array.from({ length: 12 }, (_, i) => String(199 - i))
  expect(order()).toEqual(recent)
  change(choices()[2], { checked: true })
  expect(confirm().props.children).toBe('Add 1 meeting')
  expect(order()).toEqual(recent)
  expect(choices()[2].props.checked).toBe(true)
  change(search(), { value: '  REVIEW 17  ' })
  expect(choices()).toHaveLength(11)
  change(choices()[0], { checked: true })
  expect(confirm().props.children).toBe('Add 2 meetings')
  change(search(), { value: 'Review 197' })
  expect(choices()).toHaveLength(1)
  expect(choices()[0].props.checked).toBe(true)
  change(choices()[0], { checked: false })
  expect(confirm().props.children).toBe('Add 1 meeting')
  change(search(), { value: 'Review 17' })
  expect(choices()[0].props.checked).toBe(true)
  change(search(), { value: '   ' })
  expect(order()).toEqual(['179', ...recent.slice(0, 11)])
  expect(choices()[0].props.checked).toBe(true)
  change(choices()[3], { checked: true })
  await save()
  expect(controls(render()).some(el => el.props.role === 'alert')).toBe(true)
  expect(confirm().props.disabled).toBe(false)
  await save()
  expect(addMany).toHaveBeenCalledTimes(2)
  expect(addMany).toHaveBeenLastCalledWith('f', ['179', '197'])
  expect(render().props.closing).toBe(true)
})

it('keeps checks in place until search changes or clears, including on refresh and deselection', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: String(i), title: `Review ${i}`, startedAt: 20 - i, inFolder: false }))
  const off = () => () => {}
  vi.stubGlobal('window', { yogurt: { folders: { meetingChoices: async () => [...rows], onChange: off }, meetings: { onChange: off } } })
  const refresh = async () => { render(); hooks.load(); await Promise.resolve() }
  const labels = () => controls(render()).filter(el => el.props.className === 'folder-meeting-choice')
  const order = () => labels().map(el => el.key)
  const toggle = (id: string, checked: boolean) => change(controls(labels().find(el => el.key === id)!).find(el => el.type === Checkbox)!, { checked })
  const search = (value: string) => change(controls(render()).find(el => el.props['data-dialog-focus'])!, { value })
  await refresh()
  const recent = order()
  toggle('4', true)
  expect(order()).toEqual(recent)
  await refresh()
  expect(order()).toEqual(recent)
  search('review')
  expect(order()).toEqual(['4', ...rows.filter(row => row.id !== '4').map(row => row.id)])
  const sorted = order()
  toggle('18', true)
  toggle('4', false)
  expect(order()).toEqual(sorted)
  await refresh()
  expect(order()).toEqual(sorted)
  search('review ')
  expect(order()).toEqual(['18', ...rows.filter(row => row.id !== '18').map(row => row.id)])
  toggle('7', true)
  expect(order()[0]).toBe('18')
  search('')
  expect(order()).toEqual(['7', '18', ...rows.filter(row => !['7', '18'].includes(row.id)).slice(0, 10).map(row => row.id)])
})

it('reopens with checked meetings first and does not hide selections beyond the recent limit', async () => {
  let rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: `Review ${i}`, startedAt: 30 - i, inFolder: false }))
  const off = () => () => {}, onDone = vi.fn()
  vi.stubGlobal('window', { yogurt: { folders: { meetingChoices: async () => rows, onChange: off }, meetings: { onChange: off } } })
  render(); hooks.load(); await Promise.resolve()
  change(controls(render()).find(el => el.props['data-dialog-focus'])!, { value: 'review' })
  const all = controls(render()).filter(el => el.type === Checkbox)
  for (const choice of all.slice(15)) change(choice, { checked: true })
  const beforeClose = controls(render()).filter(el => el.props.className === 'folder-meeting-choice').map(el => el.key)
  expect(beforeClose).toEqual(rows.map(row => row.id))
  render(new Set(), onDone).props.onCancel()
  const [added, draft] = onDone.mock.calls[0]
  expect(added).toBe(false)
  expect([...draft]).toEqual(rows.slice(15).map(row => row.id))
  hooks.values = []
  rows = rows.map(row => ({ ...row, inFolder: row.id === '15' }))
  render(draft); hooks.load(); await Promise.resolve()
  const reopened = controls(render(draft))
  expect(reopened.filter(el => el.props.className === 'folder-meeting-choice').map(el => el.key)).toEqual(rows.slice(16).map(row => row.id))
  expect(reopened.filter(el => el.type === Checkbox).every(el => el.props.checked)).toBe(true)
  expect(reopened.find(el => el.props['data-dialog-focus'])!.props.value).toBe('')
  expect(reopened.find(el => el.type === 'button' && el.props.className === 'modal-button primary')!.props.children).toBe('Add 14 meetings')
})

it('searches all eligible meetings and keeps long and untitled meetings accessible', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: i === 29 ? '' : i === 28 ? 'A'.repeat(200) : 'Review ' + i, startedAt: 30 - i, inFolder: i < 3 }))
  const off = () => () => {}
  vi.stubGlobal('window', { yogurt: { folders: { meetingChoices: async () => rows, onChange: off }, meetings: { onChange: off } } })
  render(); hooks.load(); await Promise.resolve()
  const choices = () => controls(render()).filter(el => el.type === Checkbox)
  const search = () => controls(render()).find(el => el.props['data-dialog-focus'])!
  const labels = () => controls(render()).filter(el => el.props.className === 'folder-meeting-choice')
  expect(labels().map(el => el.key)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 3)))
  change(search(), { value: 'review' })
  expect(choices()).toHaveLength(25)
  change(search(), { value: 'Review 0' })
  expect(choices()).toHaveLength(0)
  expect(controls(render()).find(el => el.props.role === 'status')!.props.children).toBe('Nothing found for “Review 0”.')
  change(search(), { value: 'Untitled' })
  expect(labels().map(el => el.key)).toEqual(['29'])
  change(search(), { value: 'aaaa' })
  expect(renderToStaticMarkup(labels()[0].props.children as ReactNode)).toContain(rows[28].title)
})

it('drops unavailable selections on refresh while preserving eligible selections', async () => {
  let rows = [
    { id: 'a', title: 'Review A', startedAt: 3, inFolder: false },
    { id: 'b', title: 'Review B', startedAt: 2, inFolder: false },
    { id: 'c', title: 'Review C', startedAt: 1, inFolder: false },
  ]
  const off = () => () => {}, addMany = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('window', { yogurt: { folders: { meetingChoices: async () => rows, addMany, onChange: off }, meetings: { onChange: off } } })
  const refresh = async () => { render(); hooks.load(); await Promise.resolve() }
  const choices = () => controls(render()).filter(el => el.type === Checkbox)
  await refresh()
  for (const choice of choices()) change(choice, { checked: true })
  rows = [{ ...rows[0], inFolder: true }, rows[1]]
  await refresh()
  expect(choices()).toHaveLength(1)
  expect(choices()[0].props.checked).toBe(true)
  const confirm = controls(render()).find(el => el.type === 'button' && el.props.className === 'modal-button primary')!
  expect(confirm.props.children).toBe('Add 1 meeting')
  ;(confirm.props.onClick as () => void)()
  await Promise.resolve()
  expect(addMany).toHaveBeenCalledWith('f', ['b'])
})

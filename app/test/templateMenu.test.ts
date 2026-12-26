import { beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { TemplateMenu } from '../src/renderer/src/components/TemplateMenu'
import { Modal } from '../src/renderer/src/components/Modal'
import { BUILT_IN_TEMPLATES, type Template } from '../src/shared/summaryTemplates'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], state: 0 }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = hooks.state++
    if (!(i in hooks.values)) hooks.values[i] = initial
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === 'function' ? next(hooks.values[i]) : next }]
  },
  useRef: (initial: unknown) => ({ current: initial }), useEffect: vi.fn(), useCallback: (fn: unknown) => fn,
}))
vi.mock('../src/renderer/src/motion', () => ({ usePopoverPresence: (value: unknown) => ({ value, props: {} }) }))
function find(node: ReactNode, id: unknown): ReactElement<Record<string, any>> | undefined {
  if (Array.isArray(node)) return node.map(n => find(n, id)).find(Boolean)
  if (!isValidElement<Record<string, any>>(node)) return
  return node.type === id || node.props['data-testid'] === id ? node : find(node.props.children, id)
}
const onPick = vi.fn()
const draw = (o: { template?: null; edited?: boolean; unavailable?: string } = {}) => { hooks.state = 0; return TemplateMenu({ template: 'general', suggested: 'one-on-one', edited: false, onPick, ...o }) }
beforeEach(() => { hooks.values = []; onPick.mockClear() })

it('lists every template, their own too, with the one in use checked and the suggested one marked', () => {
  const board: Template = { id: 'board', name: 'Board', custom: true, text: 'Votes.' }
  // the menu's own two states, then the list Settings keeps
  hooks.values = [undefined, undefined, [...BUILT_IN_TEMPLATES, board]]
  find(draw(), 'template-chip')!.props.onClick({ detail: 1 })
  const tree = draw()
  for (const x of [...BUILT_IN_TEMPLATES, board]) expect(find(tree, `template-${x.id}`)).toBeDefined()
  expect(['general', 'one-on-one', 'standup'].map(x => find(tree, `template-${x}`)!.props['aria-checked'])).toEqual([true, false, false])
  expect(find(find(tree, 'template-one-on-one'), 'template-suggested')).toBeDefined()
  expect(find(find(tree, 'template-standup'), 'template-suggested')).toBeUndefined()
})

it('leaves out a deleted built-in one, and calls a summary written with it General', () => {
  hooks.values = ['pointer', undefined, BUILT_IN_TEMPLATES.filter(x => x.id !== 'sales')]
  hooks.state = 0
  const tree = TemplateMenu({ template: 'sales', edited: false, onPick })
  expect(find(tree, 'template-sales')).toBeUndefined()
  expect(find(tree, 'template-retro')).toBeDefined()
  expect(find(tree, 'template-name')!.props.children).toBe('General')
})

it('rewrites at once when another is picked, and not when the same one is', () => {
  hooks.values = ['pointer']
  find(draw(), 'template-general')!.props.onClick()
  expect(onPick).not.toHaveBeenCalled()
  hooks.values = ['pointer']
  find(draw(), 'template-standup')!.props.onClick()
  expect(onPick).toHaveBeenCalledExactlyOnceWith('standup')
  expect(find(draw(), 'template-menu')).toBeUndefined()
})

it('says Auto until the AI has chosen, and still takes any pick, General too', () => {
  hooks.values = ['pointer']
  const tree = draw({ template: null })
  expect(find(tree, 'template-name')!.props.children).toBe('Auto')
  expect(BUILT_IN_TEMPLATES.some(x => find(tree, `template-${x.id}`)!.props['aria-checked'])).toBe(false)
  find(tree, 'template-general')!.props.onClick()
  expect(onPick).toHaveBeenCalledExactlyOnceWith('general')
})

it('asks before replacing an edited summary', () => {
  hooks.values = ['pointer']
  find(draw({ edited: true }), 'template-standup')!.props.onClick()
  expect(onPick).not.toHaveBeenCalled()
  expect(find(draw({ edited: true }), Modal)!.props.description).toBe('Your edits to the summary will be replaced.')
  find(draw({ edited: true }), 'template-confirm-yes')!.props.onClick()
  expect(onPick).toHaveBeenCalledExactlyOnceWith('standup')
  expect(find(draw({ edited: true }), Modal)).toBeUndefined()
})

it('stands still and says why while a summary is being written', () => {
  const chip = find(draw({ unavailable: 'Summarizing…' }), 'template-chip')!
  expect(chip.props['aria-disabled']).toBe(true)
  expect(chip.props['aria-description']).toBe('Summarizing…')
  expect(chip.props.onClick).toBeUndefined()
})

import { beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { TemplateMenu } from '../src/renderer/src/components/TemplateMenu'
import { Modal } from '../src/renderer/src/components/Modal'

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
const draw = (o: { edited?: boolean; unavailable?: string } = {}) => { hooks.state = 0; return TemplateMenu({ template: 'general', suggested: 'one-on-one', edited: false, onPick, ...o }) }
beforeEach(() => { hooks.values = []; onPick.mockClear() })

it('lists the three templates, with the one in use checked and the suggested one marked', () => {
  find(draw(), 'template-chip')!.props.onClick({ detail: 1 })
  const tree = draw()
  expect(['general', 'one-on-one', 'standup'].map(x => find(tree, `template-${x}`)!.props['aria-checked'])).toEqual([true, false, false])
  expect(find(find(tree, 'template-one-on-one'), 'template-suggested')).toBeDefined()
  expect(find(find(tree, 'template-standup'), 'template-suggested')).toBeUndefined()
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

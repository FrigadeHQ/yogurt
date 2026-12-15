import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { Check, CircleAlert, Info } from '../src/renderer/src/components/Icons'
import { Toast } from '@animate-ui/react/primitives/base-ui/toast'
import { recordingDeletedToast, toasts, TrashToast } from '../src/renderer/src/components/TrashToast'
import { LOCALES, setLanguage, t } from '../src/shared/i18n'
import type { PreCallState } from '../src/shared/preCall'

const hooks = vi.hoisted(() => ({ refs: [] as { current: unknown }[], ref: 0, effects: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, vi.fn()],
  useRef: (initial: unknown) => hooks.refs[hooks.ref++] ?? (hooks.refs[hooks.ref - 1] = { current: initial }),
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
  useLayoutEffect: vi.fn(),
}))
vi.mock('@animate-ui/react/primitives/base-ui/toast', async original => {
  const actual = await original<typeof import('@animate-ui/react/primitives/base-ui/toast')>()
  return { ...actual, Toast: { ...actual.Toast, useToastManager: vi.fn() } }
})

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
function setup(keepRecordings: boolean) {
  const get = vi.fn(async () => ({ keepRecordings })), go = vi.fn(), setKeepRecordings = vi.fn()
  vi.stubGlobal('window', { yogurt: { settings: { get, setKeepRecordings }, nav: { go } } })
  const add = vi.spyOn(toasts, 'add').mockReturnValue('recording-toast')
  const close = vi.spyOn(toasts, 'close').mockImplementation(() => {})
  return { get, go, setKeepRecordings, add, close }
}
describe('recording deletion confirmation', () => {
  it('uses an eight second toast and only navigates when its Settings action is clicked', async () => {
    const s = setup(true)
    await recordingDeletedToast()
    const toast = s.add.mock.calls[0][0]
    expect(toast).toMatchObject({ type: 'success', title: 'Recording deleted', timeout: 8000, data: { testId: 'recording-deleted-toast', actionTestId: 'recording-settings' } })
    expect(toast.actionProps?.children).toBe('Settings')
    expect(s.go).not.toHaveBeenCalled()
    toast.actionProps?.onClick?.({} as never)
    expect(s.go).toHaveBeenCalledWith('/settings/recordings')
    expect(s.close).toHaveBeenCalledWith('recording-toast')
    expect(s.setKeepRecordings).not.toHaveBeenCalled()
  })
  it('confirms deletion without a Settings action when retention is off', async () => {
    const s = setup(false)
    await recordingDeletedToast()
    expect(s.add.mock.calls[0][0]).toMatchObject({ type: 'success', title: 'Recording deleted', timeout: 8000 })
    expect(s.add.mock.calls[0][0].actionProps).toBeUndefined()
    expect(s.go).not.toHaveBeenCalled()
    expect(s.setKeepRecordings).not.toHaveBeenCalled()
  })
  it('still confirms deletion if reading the current preference fails', async () => {
    const s = setup(true); s.get.mockRejectedValueOnce(new Error('unavailable'))
    await recordingDeletedToast()
    expect(s.add.mock.calls[0][0]).toMatchObject({ type: 'success', title: 'Recording deleted', timeout: 8000 })
    expect(s.add.mock.calls[0][0].actionProps).toBeUndefined()
  })
})

describe('automatic-start failure toasts', () => {
  const state: PreCallState = { meetingId: 'background-note', start: 180_000, phase: 'failed', earlyStart: true }
  let current: PreCallState | null, changed: (state: PreCallState | null) => void
  let cleanups: (() => void)[]
  const read = vi.fn(), off = vi.fn(), go = vi.fn()
  const mount = async () => {
    hooks.ref = 0; hooks.effects = []
    TrashToast({ go, route: '' })
    cleanups = hooks.effects.map(effect => effect()).filter((cleanup): cleanup is () => void => !!cleanup)
    await Promise.resolve(); await Promise.resolve()
  }
  const unmount = () => { cleanups.forEach(cleanup => cleanup()); cleanups = [] }
  const emit = (next: PreCallState | null) => { current = next; changed(next) }
  beforeEach(() => {
    hooks.refs = []; cleanups = []; current = null
    vi.clearAllMocks()
    read.mockImplementation(async () => current)
    vi.stubGlobal('document', { createElement: () => ({}), addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: 'visible' })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), yogurt: {
      preCall: { state: read, onChange: (listener: typeof changed) => { changed = listener; return off } },
      setup: { state: async () => ({ phase: 'ready', fraction: 1 }), onState: () => vi.fn() },
      meetings: { takeRecordingReminder: async () => null, takeResumeOffer: async () => null, onChange: () => vi.fn() },
      nav: { go },
    } })
    vi.spyOn(toasts, 'add').mockReturnValue('failure-toast')
    vi.spyOn(toasts, 'close').mockImplementation(() => {})
  })
  afterEach(() => { unmount(); setLanguage('en') })

  it.each([
    ['en', 'changed', 'Calendar changed. Start manually.'],
    ['en', 'failed', "Couldn't start automatically."],
    ['de', 'changed', 'Termin geändert. Manuell starten.'],
    ['de', 'failed', 'Autostart fehlgeschlagen.'],
  ] as const)('shows a persistent %s %s toast even without the note mounted', async (locale, phase, title) => {
    setLanguage(locale)
    await mount()
    emit({ ...state, phase })
    expect(toasts.add).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title, timeout: 0, type: phase === 'changed' ? 'warning' : 'error' }))
    expect(toasts.close).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
    vi.mocked(toasts.add).mock.calls[0][0].actionProps?.onClick?.({} as never)
    expect(go).toHaveBeenCalledExactlyOnceWith('/note/background-note')
    expect(toasts.close).not.toHaveBeenCalled()
  })

  it('reads an existing failure once and does not replay it after dismissal or resubscription', async () => {
    current = state
    await mount()
    expect(toasts.add).toHaveBeenCalledOnce()
    toasts.close('failure-toast')
    emit({ ...state })
    unmount(); await mount()
    emit({ ...state, earlyStart: false })
    expect(toasts.add).toHaveBeenCalledOnce()
  })

  it.each(['changed', 'failed'] as const)('only shows Open note while away from the %s note', async phase => {
    await mount(); emit({ ...state, phase })
    const toast = { ...vi.mocked(toasts.add).mock.calls[0][0], id: 'failure-toast' }
    vi.mocked(Toast.useToastManager).mockReturnValue({ toasts: [toast] } as ReturnType<typeof Toast.useToastManager>)
    const hasAction = (route: string) => {
      hooks.ref = 0; hooks.effects = []
      const host = TrashToast({ go, route })
      const list = host.props.children.props.children.props.children
      const [shown] = list.type(list.props)
      expect(shown.props.toast).toBe(toast)
      return shown.props.children.props.children.some((child: ReactElement | false) => child && child.type === Toast.Action)
    }
    expect(hasAction('/note/background-note')).toBe(false)
    expect(hasAction('/note/other-note')).toBe(true)
    expect(hasAction('/note/background-note')).toBe(false)
    expect(hasAction('')).toBe(true)
    expect(toasts.add).toHaveBeenCalledOnce()
    expect(toasts.close).not.toHaveBeenCalled()
  })

  it.each(['countdown', 'waiting', null] as const)('closes the failure on recovery to %s and allows a later failure', async phase => {
    await mount(); emit(state)
    emit(phase ? { ...state, phase } : null)
    expect(toasts.close).toHaveBeenCalledExactlyOnceWith('failure-toast')
    emit(state)
    expect(toasts.add).toHaveBeenCalledTimes(2)
  })

  it('leaves a failure visible if automatic recording is disarmed again', async () => {
    await mount(); emit(state)
    emit({ ...state, phase: 'cancelled' })
    expect(toasts.close).not.toHaveBeenCalled()
    expect(toasts.add).toHaveBeenCalledOnce()
  })

  it.each(['countdown', 'waiting', 'cancelled'] as const)('does not announce %s from the global listener', async phase => {
    current = { ...state, phase }
    await mount(); emit(current)
    expect(toasts.add).not.toHaveBeenCalled()
  })

  it('ignores a stale initial failure after a recovery event', async () => {
    let resolve!: (state: PreCallState | null) => void
    read.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await mount(); emit(null)
    resolve(state); await Promise.resolve()
    expect(toasts.add).not.toHaveBeenCalled()
  })

  it('ignores a late snapshot after the host unmounts', async () => {
    let resolve!: (state: PreCallState | null) => void
    read.mockReturnValueOnce(new Promise(done => { resolve = done }))
    await mount(); unmount()
    resolve(state); await Promise.resolve()
    expect(off).toHaveBeenCalledOnce()
    expect(toasts.add).not.toHaveBeenCalled()
  })

  it('continues listening if the initial state request fails', async () => {
    read.mockRejectedValueOnce(new Error('unavailable'))
    await mount(); emit(state)
    expect(toasts.add).toHaveBeenCalledOnce()
  })
})

describe('resume offer after an interrupted recording', () => {
  const go = vi.fn(), takeResumeOffer = vi.fn()
  let cleanups: (() => void)[] = []
  const mount = async () => {
    hooks.ref = 0; hooks.effects = []
    TrashToast({ go, route: '' })
    cleanups = hooks.effects.map(effect => effect()).filter((cleanup): cleanup is () => void => !!cleanup)
    await Promise.resolve(); await Promise.resolve()
  }
  beforeEach(() => {
    hooks.refs = []; cleanups = []; vi.clearAllMocks()
    takeResumeOffer.mockResolvedValue({ id: 'cut', title: 'Standup' })
    vi.stubGlobal('document', { createElement: () => ({}), addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: 'visible' })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), yogurt: {
      preCall: { state: async () => null, onChange: () => vi.fn() },
      setup: { state: async () => ({ phase: 'ready', fraction: 1 }), onState: () => vi.fn() },
      meetings: { takeRecordingReminder: async () => null, takeResumeOffer, onChange: () => vi.fn() },
      nav: { go },
    } })
    vi.spyOn(toasts, 'add').mockReturnValue('offer-toast')
    vi.spyOn(toasts, 'close').mockImplementation(() => {})
  })
  afterEach(() => { cleanups.forEach(cleanup => cleanup()); cleanups = [] })

  it('shows Resume recording once and opens the note ready to resume', async () => {
    await mount()
    expect(toasts.add).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      type: 'info', id: 'resume-offer-cut', title: 'Recording · Standup', timeout: 15_000,
      data: { testId: 'resume-offer-toast', actionTestId: 'resume-offer-resume' },
    }))
    const toast = vi.mocked(toasts.add).mock.calls[0][0]
    expect(toast.actionProps?.children).toBe('Resume recording')
    expect(go).not.toHaveBeenCalled()
    toast.actionProps?.onClick?.({} as never)
    expect(toasts.close).toHaveBeenCalledWith('offer-toast')
    expect(go).toHaveBeenCalledExactlyOnceWith('/note/cut', true)
  })

  it('stays quiet when no interrupted recording is in the resume window', async () => {
    takeResumeOffer.mockResolvedValueOnce(null)
    await mount()
    expect(toasts.add).not.toHaveBeenCalled()
  })
})

describe('toast message hierarchy and status', () => {
  beforeEach(() => {
    hooks.refs = []; hooks.ref = 0; hooks.effects = []
    vi.stubGlobal('document', { createElement: () => ({}) })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  })
  afterEach(() => setLanguage('en'))
  const content = (toast: { title: unknown; description?: unknown; type?: string }) => {
    vi.mocked(Toast.useToastManager).mockReturnValue({ toasts: [{ id: 'toast', ...toast }] } as ReturnType<typeof Toast.useToastManager>)
    const host = TrashToast({ go() {}, route: '' })
    const list = host.props.children.props.children.props.children
    return list.type(list.props)[0].props.children.props.children as ReactElement<any>[]
  }
  it.each([
    ['en', "Couldn't save your latest changes. Try again before exporting.", "Couldn't save your latest changes.", 'Try again before exporting.'],
    ['de', 'Deine letzten Änderungen ließen sich nicht sichern. Versuch es noch einmal, bevor du exportierst.', 'Deine letzten Änderungen ließen sich nicht sichern.', 'Versuch es noch einmal, bevor du exportierst.'],
    ['ja', '保存できませんでした。もう一度お試しください。', '保存できませんでした。', 'もう一度お試しください。'],
  ] as const)('splits %s sentences without dropping the failure detail', (locale, title, heading, detail) => {
    setLanguage(locale)
    const [, message] = content({ title, type: 'error' })
    const [first, rest] = message.props.children
    expect(first.type).toBe(Toast.Title)
    expect(first.props.children).toBe(heading)
    expect(rest.type).toBe(Toast.Description)
    expect(rest.props.children).toBe(detail)
  })
  it.each(LOCALES)('renders the supplied numeric warning as the detail in $id', ({ id }) => {
    setLanguage(id)
    const title = t('{count} meetings moved to Trash.', { count: 3 })
    const description = t('{live} links are still live.', { count: 3, live: 3 })
    const [, message] = content({ title, description, type: 'warning' })
    const [first, rest] = message.props.children
    expect(first.type).toBe(Toast.Title)
    expect(first.props.children).toBe(title)
    expect(rest.type).toBe(Toast.Description)
    expect(rest.props.children).toBe(description)
  })
  it.each([
    ['success', Check], ['warning', CircleAlert], ['error', CircleAlert], ['info', Info], [undefined, Info],
  ] as const)('uses the %s status instead of inferring it from the heading', (type, Icon) => {
    const [icon] = content({ title: 'Moved to Trash. The link is still live.', type })
    expect(icon.type).toBe(Icon)
    expect(icon.props['aria-hidden']).toBe('true')
  })
  it('keeps a single sentence as the title without an empty description', () => {
    const [, message] = content({ title: 'Moved to Trash', type: 'success' })
    expect(message.props.children[0].props.children).toBe('Moved to Trash')
    expect(message.props.children[1]).toBeUndefined()
  })
  it('preserves rich titles and explicitly supplied descriptions', () => {
    const title = createElement('strong', null, 'Recording deleted')
    const [, rich] = content({ title })
    expect(rich.props.children[0].props.children).toBe(title)
    const [, supplied] = content({ title: 'Calendar changed. Start manually.', description: 'Open note' })
    expect(supplied.props.children[0].props.children).toBe('Calendar changed. Start manually.')
    expect(supplied.props.children[1].props.children).toBe('Open note')
  })
})

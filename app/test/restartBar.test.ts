import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { useEffect, useState, type ReactElement } from 'react'
import { RestartBar } from '../src/renderer/src/components/RestartBar'
import { ArrowLeft, LoaderCircle } from '../src/renderer/src/components/Icons'
import { toasts } from '../src/renderer/src/components/TrashToast'
import { setAutomaticUpdates, useUpdateStatus } from '../src/renderer/src/updateStatus'
import type { UpdateStatus } from '../src/shared/types'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useEffect: vi.fn() }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
const ready: UpdateStatus = { version: '0.3.9', next: '0.3.10', state: 'ready', available: true, on: true }
const restart = vi.fn(), off = vi.fn()
let notify: (next: UpdateStatus) => void, initial: (next: UpdateStatus) => void
const onStatus = vi.fn((fn: typeof notify) => { notify = fn; return off })
const status = vi.fn(() => new Promise<UpdateStatus>(resolve => { initial = resolve }))

beforeEach(() => {
  vi.clearAllMocks()
  restart.mockResolvedValue(true)
  vi.stubGlobal('window', { yogurt: { updates: { status, onStatus, restart, set: async (on: boolean) => ({ ...ready, on }) } } })
})
afterEach(() => vi.unstubAllGlobals())

function statusView() {
  let value: ReturnType<typeof useUpdateStatus>
  vi.mocked(useState).mockImplementationOnce((initial?: unknown): [unknown, (next: unknown) => void] => {
    value = initial as typeof value
    return [value, next => { value = next as typeof value }]
  })
  useUpdateStatus()
  const [mount] = vi.mocked(useEffect).mock.lastCall!
  return { get value() { return value }, mount: () => mount()! }
}

it('shares the live status, ignores stale reads and drops the cached status on unmount', async () => {
  const sidebar = statusView()
  expect(sidebar.value).toBeUndefined()
  const closeSidebar = sidebar.mount()
  const settings = statusView()
  const closeSettings = settings.mount()
  expect(onStatus).toHaveBeenCalledOnce()
  expect(status).toHaveBeenCalledOnce()
  notify(ready)
  initial({ ...ready, state: 'idle' })
  await new Promise(resolve => setImmediate(resolve))
  expect(sidebar.value).toEqual(ready)
  expect(settings.value).toEqual(ready)
  await setAutomaticUpdates(false)
  expect(sidebar.value).toEqual({ ...ready, on: false })
  expect(settings.value).toEqual(sidebar.value)
  closeSettings()
  expect(off).not.toHaveBeenCalled()
  notify({ ...ready, state: 'latest', next: undefined })
  expect(sidebar.value?.state).toBe('latest')
  expect(settings.value?.state).toBe('ready')
  closeSidebar()
  expect(off).toHaveBeenCalledOnce()
  const reopened = statusView()
  expect(reopened.value).toBeUndefined()
  reopened.mount()()
  initial(ready)
  await new Promise(resolve => setImmediate(resolve))
  expect(statusView().value).toBeUndefined()
})

it('catches an update pushed between rendering Settings and mounting its listener', () => {
  const closeSidebar = statusView().mount()
  const settings = statusView()
  notify(ready)
  const closeSettings = settings.mount()
  expect(settings.value).toEqual(ready)
  expect(onStatus).toHaveBeenCalledOnce()
  expect(status).toHaveBeenCalledOnce()
  closeSettings()
  closeSidebar()
})

it('retries a failed read when Settings opens without adding another listener', async () => {
  status.mockRejectedValueOnce(new Error('unavailable'))
  const sidebar = statusView()
  const closeSidebar = sidebar.mount()
  await vi.waitFor(() => expect(sidebar.value).toBeNull())
  const settings = statusView()
  const closeSettings = settings.mount()
  initial(ready)
  await vi.waitFor(() => expect(sidebar.value).toEqual(ready))
  expect(settings.value).toEqual(ready)
  expect(onStatus).toHaveBeenCalledOnce()
  closeSettings()
  closeSidebar()
})

function mountBar() {
  const sidebar = statusView()
  const close = sidebar.mount()
  onTestFinished(() => { close() })
  notify(ready)
  return () => {
    const root = RestartBar({ blocked: sidebar.value?.restartBlocked, pending: sidebar.value?.restarting }).props.children as ReactElement<any>
    const [trigger, popup] = root.props.children
    const button = trigger.props.render
    const [label, slot] = button.props.children
    return { button: button.props, tooltip: popup?.props.label, label: label.props.children, icon: slot.props.children.type, size: slot.props.children.props.size }
  }
}

it('keeps the restart label legible on both the resting and hover surfaces in each theme', () => {
  const styles = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
  const workspace = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
  const palettes = [...styles.matchAll(/:root:not\(\.widget\)\s*\{([^}]+)\}/g)]
  const ready = workspace.match(/\.sidebar-restart\s*\{([^}]+)\}/)![1]
  const hover = workspace.match(/\.sidebar-restart:hover[^{]*\{([^}]+)\}/)![1]
  const surfaces = [ready, hover].map(rule => rule.match(/background:light-dark\(var\(--(\w+)\),var\(--(\w+)\)\)/)!)
  expect(palettes).toHaveLength(2)
  expect(ready).toContain('color:var(--ink)')
  for (const [theme, [, palette]] of palettes.entries()) {
    const luminance = (token: string) => {
      const hex = palette.match(new RegExp('--' + token + ':\\s*#([a-f0-9]{6});', 'i'))![1]
      const [r, g, b] = hex.match(/../g)!.map(channel => parseInt(channel, 16) / 255)
        .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
      return .2126 * r + .7152 * g + .0722 * b
    }
    for (const surface of surfaces) {
      const [lo, hi] = [luminance('ink'), luminance(surface[theme + 1])].sort((a, b) => a - b)
      expect((hi + .05) / (lo + .05)).toBeGreaterThanOrEqual(4.5)
    }
  }
})

it.each(['recording', 'dictation'] as const)('keeps restart focusable and explains why it waits during %s', async blocked => {
  const render = mountBar()
  const readyBar = render()
  notify({ ...ready, restartBlocked: blocked })
  const reason = `You can restart after ${blocked}`
  const waiting = render()
  expect(waiting).toMatchObject({
    label: 'Restart to update', icon: ArrowLeft, size: readyBar.size, tooltip: reason,
    button: { type: 'button', disabled: false, 'aria-disabled': true, 'aria-description': reason },
  })
  // Ignore both a click racing the status change and one on the blocked button.
  readyBar.button.onClick()
  waiting.button.onClick()
  notify(ready)
  waiting.button.onClick()
  expect(restart).not.toHaveBeenCalled()
  expect(toasts.add).not.toHaveBeenCalled()
  const restored = render()
  expect(restored.tooltip).toBeUndefined()
  expect(restored.button['aria-disabled']).toBeUndefined()
  expect(restored.button['aria-description']).toBeUndefined()
  await restored.button.onClick()
  expect(restart).toHaveBeenCalledOnce()
})

it('unlocks without an error after a blocked restart or a cancelled quit', async () => {
  const render = mountBar()
  restart.mockResolvedValueOnce('blocked')
  const done = render().button.onClick()
  expect(render()).toMatchObject({ label: 'Restarting…', icon: LoaderCircle })
  await done
  expect(render()).toMatchObject({ label: 'Restart to update', icon: ArrowLeft, button: { disabled: false } })
  await render().button.onClick()
  expect(restart).toHaveBeenCalledTimes(2)
  expect(toasts.add).not.toHaveBeenCalled()
})

it('locks immediately on click and stays locked while the app exits', async () => {
  const render = mountBar()
  const settings = statusView()
  const close = settings.mount()
  onTestFinished(() => { close() })
  const { button, size, label } = render()
  const done = button.onClick()
  button.onClick()
  expect(settings.value?.restarting).toBe(true)
  notify({ ...ready, restartBlocked: 'dictation' })
  expect(settings.value?.restarting).toBe(true)
  notify(ready)
  expect(render()).toMatchObject({ label: 'Restarting…', icon: LoaderCircle, size, button: { disabled: true } })
  expect(button['data-alternate-label']).toBe(render().label)
  expect(render().button['data-alternate-label']).toBe(label)
  await done
  await render().button.onClick()
  expect(restart).toHaveBeenCalledOnce()
  expect(render().button.disabled).toBe(true)
  notify({ ...ready, state: 'latest' })
  expect(settings.value?.restarting).toBeFalsy()
  expect(toasts.add).not.toHaveBeenCalled()
})

it.each(['false', 'throw'])('shows one error toast on %s and clears it when retrying', async result => {
  const render = mountBar()
  if (result === 'false') restart.mockResolvedValueOnce(false)
  else restart.mockRejectedValueOnce(new Error('unavailable'))
  const failed = render().button.onClick()
  expect(render().icon).toBe(LoaderCircle)
  await failed
  expect(toasts.add).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: 'update-restart-error', type: 'error', title: "Yogurt couldn't restart.",
  }))
  const retry = render()
  expect(retry).toMatchObject({ label: 'Restart to update', icon: ArrowLeft, button: { disabled: false } })
  vi.mocked(toasts.close).mockClear()
  const done = retry.button.onClick()
  expect(toasts.close).toHaveBeenCalledExactlyOnceWith('update-restart-error')
  await done
  expect(restart).toHaveBeenCalledTimes(2)
  expect(toasts.add).toHaveBeenCalledOnce()
})

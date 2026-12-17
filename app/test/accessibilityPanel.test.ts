import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { hookAccessibilityPanel } from '../src/main/accessibilityPanel'

const mac = vi.hoisted(() => ({ create: vi.fn(), exe: vi.fn(), packaged: true, display: vi.fn() }))
vi.mock('../src/main/windows', () => ({ newWindow: mac.create }))
vi.mock('electron', () => ({
  app: { get isPackaged() { return mac.packaged }, getPath: mac.exe },
  nativeImage: { createFromDataURL: () => ({ isEmpty: () => false, resize: () => 'icon' }) },
  screen: { getDisplayMatching: mac.display },
}))

const contents = () => Object.assign(new EventEmitter(), { ipc: new EventEmitter(), mainFrame: {}, startDrag: vi.fn() })
function setup(fake = false) {
  vi.stubEnv('YOGURT_FAKE', fake ? '1' : '0')
  vi.stubEnv('YOGURT_BACKGROUND', '0')
  const file = join(process.cwd(), 'Yogurt.app')
  mac.exe.mockReturnValue(join(file, 'Contents', 'MacOS', 'Yogurt'))
  mac.display.mockReturnValue({ workArea: { x: 0, y: 0, width: 1280, height: 960 } })
  mac.packaged = true
  const owner = Object.assign(new EventEmitter(), {
    webContents: contents(), isVisible: () => true, isDestroyed: () => false, getBounds: () => ({}),
  })
  let dead = false
  const events = new EventEmitter()
  const panel = Object.assign(events, {
    webContents: contents(), setAlwaysOnTop: vi.fn(), setVisibleOnAllWorkspaces: vi.fn(), setPosition: vi.fn(),
    showInactive: vi.fn(), loadFile: async () => {}, loadURL: async () => {}, isDestroyed: () => dead,
    destroy() { dead = true; events.emit('closed') },
  })
  mac.create.mockReturnValue(panel)
  const stop = vi.fn(), onLine = vi.fn(), onExit = vi.fn(), watch = vi.fn(() => ({ stop, onLine, onExit, send: vi.fn() }))
  const onboarding = vi.fn(() => true)
  hookAccessibilityPanel(owner as unknown as BrowserWindow, onboarding, watch)
  const show = (value = true, senderFrame = owner.webContents.mainFrame) =>
    owner.webContents.ipc.emit('permissions:accessibility-panel', { senderFrame }, value)
  const drag = (senderFrame = panel.webContents.mainFrame) =>
    panel.webContents.ipc.emit('permissions:drag-application', { senderFrame }, 'untrusted')
  return { owner, panel, watch, stop, onLine, onExit, onboarding, file, show, drag }
}
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs() })

it('only the onboarding window can open the panel and only the panel can drag the running bundle', () => {
  const f = setup()
  f.show(true, {})
  f.onboarding.mockReturnValueOnce(false)
  f.show()
  expect(mac.create).not.toHaveBeenCalled()
  f.show(); f.show()
  expect(mac.create).toHaveBeenCalledOnce()
  f.drag({})
  expect(f.panel.webContents.startDrag).not.toHaveBeenCalled()
  f.drag()
  expect(f.panel.webContents.startDrag).toHaveBeenCalledWith(expect.objectContaining({ file: f.file }))
  f.show(false)
  expect(f.panel.isDestroyed()).toBe(true)
  expect(f.stop).toHaveBeenCalledOnce()
})

it('shows a passive preview without looking at Settings or dragging a file', () => {
  const f = setup(true)
  f.show()
  f.panel.emit('ready-to-show')
  expect(f.panel.showInactive).toHaveBeenCalledOnce()
  expect(f.watch).not.toHaveBeenCalled()
  f.drag()
  expect(f.panel.webContents.startDrag).not.toHaveBeenCalled()
})

it('never offers the development shell or a binary outside an app bundle', () => {
  const f = setup()
  mac.packaged = false
  f.show()
  mac.packaged = true
  mac.exe.mockReturnValue(process.execPath)
  f.show()
  expect(mac.create).not.toHaveBeenCalled()
})

it('follows a newly opened Settings pane and stops when the owner hides', () => {
  const f = setup()
  f.show()
  f.panel.emit('ready-to-show')
  const receive = f.onLine.mock.calls[0][0]
  const settings = { x: 150, y: 60, width: 600, height: 540 }
  receive(JSON.stringify(settings))
  expect(f.panel.showInactive).toHaveBeenCalledOnce()
  expect(mac.display).toHaveBeenLastCalledWith(settings)
  f.onExit.mock.calls[0][0]()
  expect(mac.display).toHaveBeenLastCalledWith(f.owner.getBounds())
  f.owner.emit('hide')
  expect(f.stop).toHaveBeenCalledOnce()
  expect(f.panel.isDestroyed()).toBe(true)
  receive('{}')
  expect(f.panel.setPosition).toHaveBeenCalledTimes(2)
})

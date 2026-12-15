import { afterEach, expect, it, vi } from 'vitest'
import { createNote } from '../src/renderer/src/createNote'
import { appShortcuts } from '../src/renderer/src/components/Shortcuts'
import { toasts } from '../src/renderer/src/components/TrashToast'

vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('opens one unfiled note when creation is requested twice before saving finishes', async () => {
  let finish!: (id: string) => void
  const createFolderNote = vi.fn(() => new Promise<string>(resolve => { finish = resolve }))
  const go = vi.fn()
  vi.stubGlobal('window', { yogurt: { meetings: { createFolderNote }, nav: { go } } })
  const pending = createNote()
  await createNote()
  expect(createFolderNote).toHaveBeenCalledExactlyOnceWith()
  expect(go).not.toHaveBeenCalled()
  finish('written-note'); await pending
  expect(go).toHaveBeenCalledExactlyOnceWith('/note/written-note')
  expect(toasts.add).not.toHaveBeenCalled()
})

it('reports a failed save without navigating and allows another attempt', async () => {
  const createFolderNote = vi.fn().mockRejectedValueOnce(new Error('save failed')).mockResolvedValue('retry-note')
  const go = vi.fn()
  vi.stubGlobal('window', { yogurt: { meetings: { createFolderNote }, nav: { go } } })
  await createNote()
  expect(go).not.toHaveBeenCalled()
  expect(toasts.add).toHaveBeenCalledExactlyOnceWith({ type: 'error', title: "Yogurt couldn't start the notes. Try again in a moment." })
  await createNote()
  expect(go).toHaveBeenCalledExactlyOnceWith('/note/retry-note')
})

it.each([['darwin', '⌘N'], ['win32', 'Ctrl+N'], ['linux', 'Ctrl+N']])('lists the existing new-note shortcut on %s', (os, shortcut) => {
  vi.stubGlobal('window', { yogurt: { os } })
  expect(appShortcuts()).toContainEqual(['New note', shortcut])
})

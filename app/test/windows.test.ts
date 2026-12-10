import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

// Mocks only: content protection is never switched on for a real window here
const made = vi.hoisted(() => [] as { hidden: boolean; destroyed: boolean; protectionCalls: number }[])
vi.mock('electron', () => ({
  BrowserWindow: class {
    static getAllWindows() { return made }
    hidden = false; destroyed = false; protectionCalls = 0
    constructor() { made.push(this) }
    setContentProtection(on: boolean) { this.protectionCalls++; this.hidden = on }
    isDestroyed() { return this.destroyed }
  },
}))
import { hiddenWhenSharing, hideWhenSharing, newWindow } from '../src/main/windows'

let platform = 'darwin'
vi.stubGlobal('process', new Proxy(process, { get: (obj, key) => key === 'platform' ? platform : Reflect.get(obj, key) }))
afterEach(() => { hideWhenSharing(false); made.length = 0; platform = 'darwin' })

const src = join(__dirname, '../src')
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
})

it('makes every Yogurt window through newWindow, so a window added later is hidden from sharing too', () => {
  const makers = files(src).filter(f => /new\s+(?:\w+\.)?(?:BrowserWindow|BaseWindow)\b/.test(readFileSync(f, 'utf8')))
  expect(makers.map(f => relative(src, f).replaceAll('\\', '/'))).toEqual(['main/windows.ts'])
})

it.each(['darwin', 'win32'])('hides current and later windows without a restart on %s', os => {
  platform = os
  const before = newWindow({}) as unknown as { hidden: boolean }
  expect(before.hidden).toBe(false)
  hideWhenSharing(true)
  expect(hiddenWhenSharing()).toBe(true)
  expect(before.hidden).toBe(true)
  const later = newWindow({}) as unknown as { hidden: boolean; destroyed: boolean }
  expect(later.hidden).toBe(true)
  // a closed window is left alone
  later.destroyed = true
  hideWhenSharing(false)
  expect(hiddenWhenSharing()).toBe(false)
  expect(made.map(w => w.hidden)).toEqual([false, true])
})

it('stays off on Linux, which cannot hide a window from capture', () => {
  platform = 'linux'
  hideWhenSharing(true)
  expect(hiddenWhenSharing()).toBe(false)
  expect((newWindow({}) as unknown as { hidden: boolean }).hidden).toBe(false)
  expect(made.every(w => w.protectionCalls === 0)).toBe(true)
})

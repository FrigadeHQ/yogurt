import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain script, no types
import { programs, signature } from '../scripts/installer-signed-check.mjs'

const require = createRequire(import.meta.url)
const signHelpers = require('../scripts/sign-installer-helpers.cjs') as {
  (context: unknown, roots?: string[]): Promise<string[]>
  pluginDlls: (roots: string[]) => string[]
}
const root = join(__dirname, '../..')

/** a Windows program file, just its headers: 32-bit like the installer's libraries or 64-bit like the app, with a signature or not */
function pe({ wide = false, signed = false, entries = 16, cut = false } = {}) {
  const b = Buffer.alloc(1024)
  b.write('MZ', 0, 'latin1')
  b.writeUInt32LE(128, 60)
  b.write('PE\0\0', 128, 'latin1')
  const optional = 128 + 24
  b.writeUInt16LE(wide ? 0x20b : 0x10b, optional)
  const table = optional + (wide ? 112 : 96)
  b.writeUInt32LE(entries, table - 4)
  if (signed) {
    b.writeUInt32LE(512, table + 32)
    // cut: the header promises a signature longer than the file
    b.writeUInt32LE(cut ? 4096 : 512, table + 36)
  }
  return b
}

function folder(files: Record<string, Buffer | string>) {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-installer-test-'))
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), data)
  }
  return dir
}

// Microsoft's Store policy 10.2.9: every program file in the installer is signed, the small libraries the installer
// carries for its own use too (0.3.119 had seven without: System.dll, nsis7z.dll, StdUtils.dll and others)
describe('which files inside an unpacked installer are signed', () => {
  it('tells a signed program from an unsigned one, 32-bit and 64-bit', () => {
    const dir = folder({
      'a.dll': pe({ signed: true }), 'b.dll': pe(), 'c.exe': pe({ wide: true, signed: true }), 'd.node': pe({ wide: true }),
    })
    expect(['a.dll', 'b.dll', 'c.exe', 'd.node'].map((f) => signature(join(dir, f)))).toEqual(['signed', 'unsigned', 'signed', 'unsigned'])
  })
  it('a signature the file is too short to hold, or a header with no room for one, is not a signature', () => {
    const dir = folder({ 'cut.dll': pe({ signed: true, cut: true }), 'old.dll': pe({ signed: true, entries: 4 }) })
    expect(signature(join(dir, 'cut.dll'))).toBe('unsigned')
    expect(signature(join(dir, 'old.dll'))).toBe('unsigned')
  })
  it('leaves other files alone: pictures, text, an empty file, something that only starts like a program', () => {
    const dir = folder({ 'a.bmp': Buffer.alloc(300, 1), 'b.txt': 'MZ', 'c.dll': '', 'd.exe': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]) })
    for (const f of ['a.bmp', 'b.txt', 'c.dll', 'd.exe']) expect(signature(join(dir, f))).toBeNull()
  })
  it('lists every program in the installer, wherever it is and whatever it is called', () => {
    const dir = folder({
      '$PLUGINSDIR/System.dll': pe(),
      '$PLUGINSDIR/modern-wizard.bmp': Buffer.alloc(64),
      '$R0/Uninstall Yogurt.exe': pe({ signed: true }),
      '$R0/Uninstall Yogurt.exe.unpacked-2/$PLUGINSDIR/nsExec.dll': pe(),
      '$PLUGINSDIR/app-64.7z.unpacked-1/Yogurt.exe': pe({ wide: true, signed: true }),
      '$PLUGINSDIR/app-64.7z.unpacked-1/resources/bin/helper.bin': pe({ wide: true }),
    })
    expect(programs(dir).filter((p: { signed: boolean }) => !p.signed).map((p: { file: string }) => p.file).sort()).toEqual([
      '$PLUGINSDIR/System.dll',
      '$PLUGINSDIR/app-64.7z.unpacked-1/resources/bin/helper.bin',
      '$R0/Uninstall Yogurt.exe.unpacked-2/$PLUGINSDIR/nsExec.dll',
    ])
    expect(programs(dir)).toHaveLength(5)
  })
})

describe("signing the installer's own libraries", () => {
  const cache = () => folder({
    'nsis/Plugins/x86-unicode/System.dll': pe(), 'nsis/Plugins/x86-ansi/System.dll': pe(), 'nsis/Bin/makensis.exe': pe(),
    'nsis/Stubs/zlib-x86-unicode': pe(), 'resources/plugins/x86-unicode/nsis7z.dll': pe(), 'resources/plugins/x86-unicode/readme.txt': 'x',
  })
  const context = (signed: boolean, signIf = async (_file: string) => true) => ({
    electronPlatformName: 'win32',
    packager: { config: {}, platformSpecificBuildOptions: signed ? { azureSignOptions: { publisherName: 'x' } } : {}, signIf },
  })

  it('finds the Unicode plugins in both of the folders makensis reads, and nothing else', () => {
    const dir = cache()
    expect(signHelpers.pluginDlls([join(dir, 'nsis'), join(dir, 'resources/plugins'), join(dir, 'missing')])).toEqual([
      join(dir, 'nsis/Plugins/x86-unicode/System.dll'), join(dir, 'resources/plugins/x86-unicode/nsis7z.dll'),
    ])
  })
  it('a signed build signs each one, the same way as the app', async () => {
    const dir = cache()
    const seen: string[] = []
    const done = await signHelpers(context(true, async (f) => { seen.push(f); return true }), [join(dir, 'nsis'), join(dir, 'resources/plugins')])
    expect(seen).toEqual(done)
    expect(seen.map((f) => f.slice(dir.length + 1).split('\\').join('/'))).toEqual(['nsis/Plugins/x86-unicode/System.dll', 'resources/plugins/x86-unicode/nsis7z.dll'])
  })
  it('a build that is not signed (a preview, a test, a build at home) touches nothing, and neither does a Mac or Linux build', async () => {
    const never = async () => { throw new Error('signed') }
    expect(await signHelpers(context(false, never), [cache()])).toEqual([])
    expect(await signHelpers({ ...context(true, never), electronPlatformName: 'darwin' }, [cache()])).toEqual([])
  })
  it('a signed build stops when a library was not signed, or none were found', async () => {
    const dir = cache()
    await expect(signHelpers(context(true, async () => false), [dir])).rejects.toThrow(/was not signed/)
    await expect(signHelpers(context(true), [join(dir, 'missing')])).rejects.toThrow(/were not found/)
  })
  it('electron-builder still says where it keeps them (not part of its public API, so an update could move it)', () => {
    const tools = require('app-builder-lib/out/toolsets/windows')
    expect(typeof tools.getMakeNsisPath).toBe('function')
    expect(typeof tools.getNsisPluginsPath).toBe('function')
  })
  it('runs for every Windows build, and a signed release checks inside its installer before anything is uploaded', () => {
    expect(readFileSync(join(root, 'app/scripts/after-pack.cjs'), 'utf8')).toContain("require('./sign-installer-helpers.cjs')(context)")
    // a Windows checkout has \r\n line ends
    const preview = readFileSync(join(root, '.github/workflows/preview.yml'), 'utf8').replace(/\r\n/g, '\n')
    const step = preview.match(/- name: Check inside the installer\n([\s\S]*?)\n      [-#]/)?.[1] ?? ''
    expect(step).toContain("if: runner.os == 'Windows' && env.SIGNED == 'true'")
    expect(step).toContain('node app/scripts/installer-signed-check.mjs app/dist/Yogurt-windows-x64.exe')
    expect(preview.indexOf('Check inside the installer')).toBeLessThan(preview.indexOf('actions/upload-artifact@'))
  })
})

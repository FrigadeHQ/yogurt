// Every program file inside a Windows installer is signed (Microsoft's Store policy 10.2.9): the app's files, the
// uninstaller, and the small libraries the installer and the uninstaller carry for their own use (NSIS plugins, which
// scripts/sign-installer-helpers.cjs signs). The installer is unpacked with 7-Zip, never run, so this works on any system:
//   node scripts/installer-signed-check.mjs dist/Yogurt-windows-x64.exe
// It says which files carry a signature, not whose: Windows checks that part (preview.yml, Get-AuthenticodeSignature).
import { execFileSync } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function bytes(fd, at, length) {
  const b = Buffer.alloc(length)
  return b.subarray(0, readSync(fd, b, 0, length, at))
}

/** 'signed' or 'unsigned' for a Windows program or library (exe, dll, node: whatever its name), null for any other file */
export function signature(file) {
  const fd = openSync(file, 'r')
  try {
    const dos = bytes(fd, 0, 64)
    if (dos.length < 64 || dos.toString('latin1', 0, 2) !== 'MZ') return null
    const at = dos.readUInt32LE(60)
    const pe = bytes(fd, at, 24 + 240)
    if (pe.length < 24 + 96 || pe.toString('latin1', 0, 4) !== 'PE\0\0') return null
    // the optional header: 32-bit programs keep their table of extras 16 bytes earlier than 64-bit ones
    const magic = pe.readUInt16LE(24)
    const table = magic === 0x20b ? 24 + 112 : magic === 0x10b ? 24 + 96 : 0
    if (!table || pe.length < table + 40) return null
    // entry 4 is the signature (certificate table): where in the file, and how long
    const [where, length] = [pe.readUInt32LE(table + 32), pe.readUInt32LE(table + 36)]
    const signed = pe.readUInt32LE(table - 4) > 4 && length > 8 && where > 0 && where + length <= statSync(file).size
    return signed ? 'signed' : 'unsigned'
  } finally {
    closeSync(fd)
  }
}

function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []))
}

/** every program file under dir, signed or not (paths from dir, with forward slashes) */
export function programs(dir) {
  return filesIn(dir)
    .map((file) => ({ file: relative(dir, file).split('\\').join('/'), signed: signature(file) }))
    .filter((p) => p.signed)
    .map((p) => ({ ...p, signed: p.signed === 'signed' }))
    .sort((a, b) => a.file.localeCompare(b.file))
}

function sevenZip() {
  for (const exe of [process.env.SEVENZIP, '7z', '7zz'].filter(Boolean)) {
    try { execFileSync(exe, ['i'], { stdio: 'ignore' }); return exe } catch { /* the next one */ }
  }
  throw new Error('7-Zip is needed to look inside the installer (7z or 7zz, or SEVENZIP=<path>)')
}

/** unpacks an installer, the app's archive inside it and the uninstaller (an installer too) into dir */
export function unpack(installer, dir, exe = sevenZip()) {
  let n = 0
  const open = (file, into, type) => {
    execFileSync(exe, ['x', '-y', '-bd', `-t${type}`, `-o${into}`, file], { stdio: ['ignore', 'ignore', 'pipe'] })
    for (const inner of filesIn(into)) {
      const kind = /\.7z$/i.test(inner) ? '7z' : /\.exe$/i.test(inner) ? 'nsis' : null
      if (!kind) continue
      // most programs are not installers: 7-Zip says so and nothing is unpacked
      try { open(inner, `${inner}.unpacked-${++n}`, kind) } catch (e) { if (kind === '7z') throw e }
    }
  }
  open(installer, dir, 'nsis')
}

function main(installer) {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-installer-'))
  try {
    unpack(resolve(installer), dir)
    const all = programs(dir)
    const unsigned = all.filter((p) => !p.signed)
    console.log(`${all.length - unsigned.length} of ${all.length} program files inside ${installer} are signed`)
    // an installer always carries these: without them the unpacking went wrong, and the count above means nothing
    for (const [what, found] of [['its own libraries ($PLUGINSDIR)', all.some((p) => p.file.startsWith('$PLUGINSDIR/'))],
      ['an uninstaller', all.some((p) => /(^|\/)Uninstall [^/]*\.exe$/.test(p.file))],
      ['the app', all.some((p) => /\.7z\.unpacked-\d+\//.test(p.file))]]) {
      if (!found) throw new Error(`${what} not found inside ${installer}: was it unpacked?`)
    }
    for (const p of unsigned) console.log(`not signed: ${p.file}`)
    return unsigned.length ? 1 : 0
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) { console.error('usage: node scripts/installer-signed-check.mjs <installer.exe>'); process.exit(2) }
  process.exit(main(process.argv[2]))
}

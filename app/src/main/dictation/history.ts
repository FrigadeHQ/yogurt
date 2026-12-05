import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import type { Dictation } from '../../shared/dictation'

/** Past dictations, newest first, in a file in the profile (dictations.json); only on this computer */
export function createHistory(file: string, max = 500) {
  let items: Dictation[] = []
  try { const v = JSON.parse(readFileSync(file, 'utf8')); if (Array.isArray(v)) items = v } catch { /* none yet */ }
  const save = () => {
    mkdirSync(dirname(file), { recursive: true })
    // write-then-rename, so a crash mid-save never leaves half a file
    writeFileSync(`${file}.tmp`, JSON.stringify(items))
    renameSync(`${file}.tmp`, file)
  }
  return {
    list: (): Dictation[] => items,
    add(text: string, ms: number): Dictation {
      const d = { id: randomUUID(), text, at: Date.now(), ms }
      items = [d, ...items].slice(0, max)
      save()
      return d
    },
    remove(id: string) { items = items.filter((d) => d.id !== id); save() },
    clear() { items = []; save() },
  }
}

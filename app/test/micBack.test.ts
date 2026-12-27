import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A chosen mic that is unplugged during a recording gives way to the Mac's own. When it is plugged in again the
// recording goes back to it (#363: it stayed on the Mac's mic, which is off with the lid closed, so the person's side
// was silence). This runs the recorder's decision (yogurt-audio mic-back: "USING LEFT HERE..." lines in, - for none;
// the mic to go back to, or -, per line out).
const bin = join(import.meta.dirname, '../resources/bin/yogurt-audio')
const run = existsSync(bin) && process.platform === 'darwin'

function back(lines: string[]): string[] {
  return execFileSync(bin, ['mic-back'], { input: lines.join('\n') + '\n' }).toString().trim().split('\n')
}

describe.skipIf(!run)('going back to the chosen mic when it is plugged in again', () => {
  it('goes back once the mic that went away is here again', () => {
    expect(back(['- desk-mic built-in', '- desk-mic built-in desk-mic'])).toEqual(['-', 'desk-mic'])
  })
  it('leaves Auto alone when no chosen mic went away', () => {
    expect(back(['- - built-in desk-mic'])).toEqual(['-'])
  })
  it('stays on a mic the person picked meanwhile', () => {
    expect(back(['headset desk-mic built-in headset desk-mic'])).toEqual(['-'])
  })
})

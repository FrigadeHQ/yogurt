import { spawn } from 'node:child_process'
import { audioHelperPath } from '../capture'

/**
 * Every other app silent until the returned stop is called (yogurt-audio mute-others; Yogurt's own sounds still play).
 * The helper mutes only when System Audio Recording is already allowed and never asks; the mute ends with the helper.
 * It says "muting" once other apps are silent, and each problem on stderr.
 */
export function muteOtherAudio(): () => void {
  const child = spawn(audioHelperPath(), ['mute-others'], { stdio: ['pipe', 'pipe', 'pipe'] })
  child.on('error', () => console.warn('DICTATION mute-unavailable'))
  child.stdout?.on('data', (line: Buffer) => console.info(`DICTATION ${String(line).trim()}`))
  child.stderr?.on('data', (line: Buffer) => console.warn(`DICTATION ${String(line).trim()}`))
  return () => { child.kill() }
}

import { utilityProcess } from 'electron'
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/**
 * transcribe.cpp's library for this computer, outside app.asar (see asarUnpack): the bindings would look for it inside
 * the archive, where it can't be loaded. undefined: the package isn't there (it then looks for itself).
 */
function library(): string | undefined {
  const [tuple, file] = ({ darwin: ['darwin-arm64-metal', 'libtranscribe.dylib'], win32: ['win32-x64-cpu-vulkan', 'transcribe.dll'], linux: ['linux-x64-cpu-vulkan', 'libtranscribe.so'] } as Record<string, string[]>)[process.platform] ?? []
  try { return join(dirname(createRequire(import.meta.url).resolve(`@transcribe-cpp/${tuple}/package.json`)), file).replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked') } catch { return undefined }
}

/**
 * cohere-server (cohereWorker.ts, bundled as workerPath) started in a utility process of Electron's, looking to
 * asr/server.ts like a program of its own: Yogurt's Electron can't run scripts as Node (its runAsNode fuse is off).
 */
export const forkCohere = (workerPath: string) => (args: string[]): ChildProcess => {
  const lib = library()
  return forkWorker(workerPath, lib ? { TRANSCRIBE_LIBRARY: lib } : {})(args)
}

/** a speech server that is a script of Yogurt's (cohere-server, tinyasr-server) in a utility process of its own */
export const forkWorker = (workerPath: string, env: Record<string, string> = {}) => (args: string[]): ChildProcess => {
  const p = utilityProcess.fork(workerPath, args, { serviceName: 'Yogurt Speech', stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } })
  const child = Object.assign(new EventEmitter(), {
    stderr: p.stderr, exitCode: null as number | null, signalCode: null as string | null,
    get pid() { return p.pid },
    kill: () => p.kill(),
  })
  p.once('exit', (code) => { child.exitCode = code; child.emit('exit', code, null) })
  return child as unknown as ChildProcess
}

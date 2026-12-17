import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWhisperServer } from '../src/main/asr/server'

describe('cohere-server', () => {
  it('is started through its fork (a utility process in the app) with the model, the address and the threads: no beam and no VAD; -ng keeps it on the processor', async () => {
    const d = mkdtempSync(join(tmpdir(), 'yogurt-co-')), js = join(d, 'co.js')
    // a stand-in: writes down its arguments and answers GET /
    writeFileSync(js, `
      const fs = require('fs'), a = process.argv
      fs.writeFileSync(${JSON.stringify(join(d, 'args'))}, JSON.stringify(a.slice(2)))
      require('http').createServer((q, r) => r.end('ok')).listen(Number(a[a.indexOf('--port') + 1]), a[a.indexOf('--host') + 1])
    `)
    const forked: string[][] = []
    const s = createWhisperServer({ binary: 'cohere-server', engine: 'cohere', model: '/m/co.gguf', vadModel: '/vad.bin', cpuOnly: true,
      fork: (args) => { forked.push(args); return spawn(process.execPath, [js, ...args], { stdio: ['ignore', 'ignore', 'pipe'] }) } })
    try {
      expect(await s.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      expect(forked).toHaveLength(1)
      const a = JSON.parse(readFileSync(join(d, 'args'), 'utf8')) as string[]
      expect(a.slice(0, 4)).toEqual(['-m', '/m/co.gguf', '--host', '127.0.0.1'])
      expect(a).toContain('-ng')
      for (const no of ['-bs', '--vad', '-vm']) expect(a).not.toContain(no)
    } finally { await s.stop() }
  })
})

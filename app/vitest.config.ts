import { defineConfig } from 'vitest/config'
// GitHub's Windows runners open and write SQLite many times slower than a Mac: tests that take a second here pass 5 s there,
// and on a slow runner the ones that fill a library took 40 s
export default defineConfig({ test: { include: ['test/**/*.test.ts'], setupFiles: ['test/setup/locale.ts'], testTimeout: process.platform === 'win32' ? 60_000 : 5_000, hookTimeout: process.platform === 'win32' ? 30_000 : 10_000 } })

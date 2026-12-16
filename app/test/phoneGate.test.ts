import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { companionWanted } from '../src/main/companion/gate'
import { PhoneSettings } from '../src/renderer/src/components/PhoneSettings'
import type { CompanionStatus } from '../src/shared/companion'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn() }))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const paired: CompanionStatus = { paired: { name: 'Test iPhone', lastSeen: 1 }, pairing: null, pairingClosed: null, error: null, connected: false, syncing: false }

it('the companion runs on every computer; in fake mode only when a test asks for it', () => {
  expect(companionWanted({}, false)).toBe(true)
  expect(companionWanted({}, true)).toBe(false)
  expect(companionWanted({ YOGURT_FAKE_COMPANION: '1' }, true)).toBe(true)
})

it('Settings shows the iPhone section on every computer while the companion runs', async () => {
  const react = await vi.importActual<typeof import('react')>('react')
  for (const os of ['darwin', 'win32', 'linux']) {
    vi.stubGlobal('window', { yogurt: { os } })
    vi.mocked(useState).mockImplementation(react.useState).mockImplementationOnce(() => [paired, vi.fn()])
    expect(renderToStaticMarkup(createElement(PhoneSettings))).toContain('data-testid="phone-settings"')
  }
})

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ScreenArt } from '../src/renderer/src/components/OnboardingArt'
import { Onboarding } from '../src/renderer/src/screens/Onboarding'

it('shows one picture for the whole permissions page, whichever rows are open', () => {
  const html = renderToStaticMarkup(createElement(Onboarding, {
    state: { phase: 'ready', fraction: 1 },
    plan: { intro: false, steps: [{ kind: 'notifications', status: 'unknown' }] },
    onDone: () => {},
  }))

  // the picture is the two sounds a recording is made of; neither is asked for here, so both were allowed before and are live
  expect(html).toContain('data-testid="record-art"')
  expect(html).toContain('data-active="true" data-channel="mic"')
  expect(html).toContain('data-active="true" data-channel="systemAudio"')
  expect(html).not.toContain('data-testid="notice-art"')
  expect(html).toContain('data-testid="permission-detail" class="finish-setup-detail">Alerts you before meetings and when calls start.<')
  expect(html).not.toContain('Asks you to record when a call starts.')
  // the only row open is optional: its group says so, there is no Required group, and Continue does not wait for it
  expect(Array.from(html.matchAll(/class="ob-group-label">(\w+)</g), m => m[1])).toEqual(['Optional'])
  expect(html).not.toMatch(/data-testid="step-continue"[^>]*disabled/)
  expect(html).not.toContain('data-testid="step-later"')
})

it('offers Set up later before Continue while a required permission is missing', () => {
  const html = renderToStaticMarkup(createElement(Onboarding, {
    state: { phase: 'ready', fraction: 1 },
    plan: { intro: false, steps: [{ kind: 'mic', status: 'unknown' }, { kind: 'notifications', status: 'unknown' }] },
    onDone: () => {},
  }))

  expect(html).toMatch(/data-testid="step-later"[^>]*>Set up later<\/button><button data-testid="step-continue"[^>]*disabled/)
  expect(html).not.toContain('Turn on the microphone and call audio to continue.')
  expect(html).not.toContain('permissions-need')
  // two groups, each under its own heading, and each row's button is described by its group
  expect(Array.from(html.matchAll(/class="ob-group-label">(\w+)</g), m => m[1])).toEqual(['Required', 'Optional'])
  expect(html).toMatch(/id="permission-allow-mic"[^>]*aria-describedby="permissions-required permission-detail-mic"/)
  expect(html).toMatch(/id="permission-allow-notifications"[^>]*aria-describedby="permissions-optional permission-detail-notifications"/)
  // the microphone is asked for here and not on yet, so its side of the picture is still; call audio was allowed before
  expect(html).toContain('data-active="false" data-channel="mic"')
  expect(html).toContain('data-active="true" data-channel="systemAudio"')
  // no row carries the page's main button
  expect(html.match(/data-primary/g)).toHaveLength(1)
})

it('draws the recording reminder as a plain notification', () => {
  const html = renderToStaticMarkup(createElement(ScreenArt, { kind: 'notifications' }))

  expect(html).toContain('data-testid="notice-art"')
  expect(html).toContain('Take notes?')
  expect(html).toContain('Start recording')
  expect(html).not.toContain('ob-prompt-countdown')
})

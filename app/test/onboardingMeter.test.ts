import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { LevelBars } from '../src/renderer/src/components/LevelBars'
import { RecordingPill } from '../src/renderer/src/components/RecordingPill'
import { DictationArt, dictationDemo, playCallClip, RecordArt, SpeakerNamesArt, WelcomeArt } from '../src/renderer/src/components/OnboardingArt'
import { AccessibilityPanel } from '../src/renderer/src/windows/AccessibilityPanel'
import { DictationPill } from '../src/renderer/src/windows/Dictation'
import { LOCALES, setLanguage, t } from '../src/shared/i18n'

afterEach(() => { vi.unstubAllGlobals(); setLanguage('en') })

it('asks to turn on Yogurt first, offers dragging only if missing and keeps Close outside the drag target', () => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin' } })
  const html = renderToStaticMarkup(createElement(AccessibilityPanel))
  const drag = html.match(/<div[^>]*draggable="true"[^>]*>(.*?)<\/div><button[^>]*aria-label="Close".*<\/button><\/div>$/)?.[1]
  expect(drag).toContain('<img ')
  expect(drag?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('Turn on Yogurt If it’s missing, drag the icon into the list.')
})

it('holds a single meter frame in Settings and uses the live meter on the recorder', () => {
  const render = (illustration: boolean, expanded = false) => renderToStaticMarkup(createElement(RecordingPill, { time: '0:24', illustration, expanded }))
  const sample = render(true)
  expect(sample).toMatch(/<svg data-testid="widget-wave"/)
  expect(sample.match(/<rect /g)).toHaveLength(5)
  expect([...sample.matchAll(/<rect[^>]*width="1.75" height="(\d+)"/g)].map(match => Number(match[1]))).toEqual([8, 10, 12, 10, 8])
  expect(sample).not.toContain('non-scaling-stroke')
  expect(sample).toContain('data-testid="logo"')
  expect(sample).toContain('widget-time')
  expect(sample).toContain('width="15" height="16"')
  const live = renderToStaticMarkup(createElement(LevelBars, { height: 16, testId: 'widget-wave', className: 'text-[var(--pill-accent)]' }))
  expect(render(false)).toContain(live)
  expect(render(false)).toContain('data-testid="logo"')
  expect(render(false)).toContain('widget-time')
  const expanded = render(false, true)
  expect(expanded).toContain('data-testid="logo"')
  expect(expanded).toContain(live)
  expect(live.match(/non-scaling-stroke/g)).toHaveLength(5)
})

it('identifies both sources and gives the first allowed speaker the only turn', () => {
  for (const active of [[], ['mic'], ['systemAudio'], ['mic', 'systemAudio'], ['systemAudio', 'mic']] as const) {
    const html = renderToStaticMarkup(createElement(RecordArt, { active }))
    expect(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('Microphone You Call audio Everyone else')
    const speaking = [...html.matchAll(/data-channel="(\w+)" data-speaking="true"/g)].map(match => match[1])
    expect(speaking).toEqual(active.slice(0, 1))
  }
})

it('shows Nina and You without call controls on Welcome and keeps the controls in the speaker example', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  const welcome = renderToStaticMarkup(createElement(WelcomeArt))
  const speakers = renderToStaticMarkup(createElement(SpeakerNamesArt))
  expect(welcome).toContain('>Nina<')
  expect(welcome).toContain('>You<')
  for (const icon of ['Mic', 'Video', 'PhoneOff']) {
    expect(welcome).not.toContain(`data-icon="${icon}"`)
    expect(speakers).toContain(`data-icon="${icon}"`)
  }
})

it('starts the welcome pill at rest in the illustration layout, without native morph positioning', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  const html = renderToStaticMarkup(createElement(WelcomeArt))
  expect(html).toContain(renderToStaticMarkup(createElement(RecordingPill, { illustration: true, speaking: false, time: '0:24' })))
  expect(html).not.toContain('widget-morph')
})

function clip() {
  let pending: VideoFrameRequestCallback | undefined
  const video = Object.assign(new EventTarget(), {
    paused: false, seeking: false, ended: false, currentTime: 0, playbackRate: 1, defaultPlaybackRate: 1,
    requestVideoFrameCallback(callback: VideoFrameRequestCallback): number { pending = callback; return 1 },
    cancelVideoFrameCallback(_id: number) { pending = undefined },
  }) as HTMLVideoElement
  return { video, show(mediaTime: number) { pending?.(0, { mediaTime } as VideoFrameCallbackMetadata) } }
}

it('follows speech in the presented clip and rests during the smile, buffering and pause', () => {
  const { video, show } = clip()
  const changes: boolean[] = []
  const stop = playCallClip(video, 'speaker', on => changes.push(on))
  expect(changes).toEqual([])
  show(0)
  show(1)
  expect(changes).toEqual([true])
  show(4.5) // a frame of the speaker smiling
  expect(changes).toEqual([true, false])
  for (const event of ['waiting', 'stalled', 'pause', 'ended']) {
    show(0)
    video.dispatchEvent(new Event(event))
    expect(changes.slice(-2)).toEqual([true, false])
  }
  stop?.()
  show(1)
  expect(changes.at(-1)).toBe(false)
})

it('slows both clips and loops only the calmer part of the listener clip', () => {
  const speaker = clip(), listener = clip()
  const stopSpeaker = playCallClip(speaker.video, 'speaker')
  const stopListener = playCallClip(listener.video, 'listener')
  expect(listener.video.playbackRate).toBeLessThan(1)
  expect(speaker.video.playbackRate).toBe(listener.video.playbackRate)
  expect(speaker.video.currentTime).toBe(0)
  expect(listener.video.currentTime).toBeGreaterThan(0)
  listener.video.currentTime = 4
  listener.show(listener.video.currentTime)
  expect(listener.video.currentTime).toBeLessThan(4)
  stopSpeaker?.()
  stopListener?.()
})

it('dictates each translated example in turn and types exactly what the pill heard', () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const typed: string[] = []
    let previous = ''
    for (const { phase, view, text } of dictationDemo()) {
      if (phase === 'rest') previous = ''
      if (phase === 'typed') {
        expect(previous, id).toBe(text)
        typed.push(text)
      }
      if (view.state !== 'listening') continue
      expect(phase).toBe('held')
      const words = view.words ?? ''
      expect(text.startsWith(words) && words.startsWith(previous), id).toBe(true)
      if (view.paused) expect(words).toBe(previous)
      else {
        expect(view.held, id).toBe(previous.length)
        if (words) expect(words.length, id).toBeGreaterThan(previous.length)
      }
      previous = words
    }
    expect(typed, id).toEqual([t("I'll send it today."), t('Can we meet at ten?'), t("I'm on my way.")])
    expect(new Set(typed).size, id).toBe(3)
  }
})

it('shows live words in the pill, rests the dots in pauses and finishes before typing', () => {
  const text = "I'll send it today."
  const demo = dictationDemo().filter(step => step.text === text)
  expect(demo[0]).toMatchObject({ phase: 'rest', view: { state: 'starting' } })
  const pills = demo.filter(step => step.phase === 'held').map(({ view }) =>
    renderToStaticMarkup(createElement(DictationPill, { view, illustration: true })))
  expect(pills.map(html => html.replace(/<[^>]*>/g, '').replaceAll('&#x27;', "'"))).toEqual([
    '', "I'll", "I'll send it", "I'll send it", text, text,
  ])
  expect(pills[0]).not.toContain('live-dots')
  for (const html of pills.slice(1)) {
    expect(html).toContain('data-testid="dictation-words"')
    expect(html).toContain('live-dots')
  }
  expect(pills.map(html => html.includes('data-paused'))).toEqual([false, false, false, true, false, true])
  expect(demo.at(-2)).toMatchObject({ phase: 'finishing', view: { state: 'finishing' } })
  expect(demo.at(-1)).toMatchObject({ phase: 'typed', view: { state: 'starting' } })
})

it('shows the original call photos and completed dictation under reduced motion', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  for (const [art, count] of [[WelcomeArt, 2], [SpeakerNamesArt, 3]] as const) {
    const call = renderToStaticMarkup(createElement(art))
    expect(call).not.toContain('<video')
    expect(call.match(/<img /g)).toHaveLength(count)
  }
  const dictation = renderToStaticMarkup(createElement(DictationArt, { shortcut: 'Fn' }))
  expect(dictation).toContain('Fn')
  expect(dictation).toContain('send it today.')
  expect(dictation).not.toContain('Can we meet at ten?')
  expect(dictation).toContain('data-testid="dictation-pill"')
  expect(dictation).toContain('data-state="starting"')
  expect(dictation).not.toContain('live-dots')
})

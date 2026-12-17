import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, CalendarDays, Check, FileText, Mic, PhoneOff, Plus, Video, X } from './Icons'
import type { GranolaStatus } from '../../../shared/granola'
import type { PermissionKind } from '../../../shared/types'
import { AppIcon, Logo } from './Logo'
import { language, t } from '../../../shared/i18n'
import { RecordingPill } from './RecordingPill'
import { LevelBars } from './LevelBars'
import { DictationPill } from '../windows/Dictation'
import { ShortcutKeys } from './ShortcutKeys'
import { shortcutLabel, type DictationView } from '../../../shared/dictation'
import { onMac } from '../keys'
import { motion, useReducedMotion } from '../motion'
import ninaPhoto from '../assets/onboarding/nina.webp'
import lincolnPhoto from '../assets/onboarding/lincoln.webp'
import mayaPhoto from '../assets/onboarding/maya.webp'

/*
 * The first run's pictures, built from the app's own surfaces so they match both themes. Each shows what its screen
 * does, literally: the call written down, the two sides of the sound, the meeting from the calendar, the card when a
 * call starts, Them becoming names. They sit in an aria-hidden stage: the words next to them say the same thing.
 * Motion stops under prefers-reduced-motion, showing the end of each story.
 */

const d = (i: number) => ({ ['--i' as string]: i })

// A build without the optional motion clips uses the same posters as reduced motion.
const clips = import.meta.glob<string>('../assets/onboarding/*.webm', { eager: true, query: '?url', import: 'default' })
const nina = { name: 'Nina', photo: ninaPhoto, clip: clips['../assets/onboarding/nina.webm'] }
const maya = { name: 'Maya', photo: mayaPhoto, clip: clips['../assets/onboarding/maya.webm'] }

/** The clips are silent. Follow presented frames so a pause or a buffering video can't leave the meter running. */
export function playCallClip(video: HTMLVideoElement, role: 'speaker' | 'listener', onSpeech?: (speaking: boolean) => void) {
  video.defaultPlaybackRate = video.playbackRate = .7
  if (role === 'speaker' && !onSpeech) return
  let speaking = false
  const speech = (next: boolean) => {
    if (speaking === next) return
    speaking = next
    onSpeech?.(next)
  }
  const quiet = () => speech(false)
  const stops = ['pause', 'waiting', 'stalled', 'seeking', 'ended', 'emptied', 'error']
  if (onSpeech) for (const event of stops) video.addEventListener(event, quiet)
  // The listener blinks several times at the start. Repeat the calmer nod and its settled tail.
  let tail = true
  if (role === 'listener') video.currentTime = 2.18
  const frame: VideoFrameRequestCallback = (_, { mediaTime }) => {
    if (role === 'speaker') {
      // The speaker holds a smile between phrases.
      speech(!video.paused && !video.seeking && !video.ended && (mediaTime < 4.25 || mediaTime >= 4.7))
    } else if (mediaTime >= 2.88 && !video.seeking && !video.paused) {
      tail = !tail
      video.currentTime = tail ? 2.18 : 1.75
    }
    pending = video.requestVideoFrameCallback(frame)
  }
  let pending = video.requestVideoFrameCallback(frame)
  return () => {
    video.cancelVideoFrameCallback(pending)
    if (onSpeech) for (const event of stops) video.removeEventListener(event, quiet)
    quiet()
  }
}

function listenerClip(video: HTMLVideoElement | null) {
  if (video) return playCallClip(video, 'listener')
}

function CallWindow({ welcome = false }: { welcome?: boolean }) {
  const reduced = useReducedMotion()
  const [speaking, setSpeaking] = useState(false)
  const speakerClip = useCallback((video: HTMLVideoElement | null) => {
    if (video) return playCallClip(video, 'speaker', welcome ? setSpeaking : undefined)
  }, [welcome])
  const you = { name: t('You'), photo: lincolnPhoto, clip: clips['../assets/onboarding/lincoln.webm'] }
  const people = welcome ? [nina, you] : [nina, you, maya]
  return <div className="ob-call">
    <div className="ob-call-grid">
      {people.map(person => <div key={person.photo} className="ob-tile" data-talking={person === nina}>
        {reduced || !person.clip
          ? <img src={person.photo} alt="" />
          : <video ref={person === nina ? speakerClip : person === you ? listenerClip : undefined}
              src={person.clip} poster={person.photo} autoPlay muted loop playsInline />}
        <span className="ob-tile-name">{person.name}</span>
      </div>)}
    </div>
    {welcome
      ? <RecordingPill illustration speaking={!reduced && speaking} time="0:24" />
      : <div className="ob-call-controls"><Mic size={13} /><Video size={14} /><PhoneOff size={13} /></div>}
  </div>
}

export function WelcomeArt() {
  return <div className="ob-scene ob-conversation"><CallWindow welcome /></div>
}

/** The picture explains the current permission. Permission status is in the step text. */
export function ScreenArt({ kind }: { kind: PermissionKind }) {
  switch (kind) {
    case 'mic':
    case 'systemAudio': return <RecordArt active={[kind]} />
    case 'calendar': return <CalendarArt />
    case 'notifications': return <NoticeArt />
    case 'accessibility': return <SpeakerNamesArt />
  }
}

type Channel = 'mic' | 'systemAudio'

/** Give the other source a turn if it's available, otherwise let the only source continue. */
export function nextMeterTurn(active: readonly Channel[], finished: Channel) {
  return active.find(kind => kind !== finished) ?? active[0]
}

export function RecordArt({ active }: { active: readonly Channel[] }) {
  const granted = useRef(active)
  const [speaker, setSpeaker] = useState<Channel | undefined>(active[0])
  useLayoutEffect(() => {
    granted.current = active
    if (!speaker || !active.includes(speaker)) setSpeaker(active[0])
  }, [active, speaker])
  // A grant during a phrase changes who goes next without restarting the current meter.
  const handOff = useCallback(() => {
    if (!speaker) return
    const next = nextMeterTurn(granted.current, speaker)
    if (next === speaker) return 'repeat' as const
    setSpeaker(next)
  }, [speaker])
  const speaking = speaker && active.includes(speaker) ? speaker : undefined
  const lanes = [
    { kind: 'mic' as const, Icon: Mic, who: t('You'), from: t('Microphone') },
    { kind: 'systemAudio' as const, Icon: AudioLines, who: t('Everyone else'), from: t('Call audio') },
  ]
  return (
    <div data-testid="record-art" className="ob-scene">
      <div className="ob-card ob-record">
        {lanes.map(({ kind, Icon, who, from }) => (
          <div key={kind} className="ob-lane" data-active={active.includes(kind)} data-channel={kind} data-speaking={speaking === kind}>
            <span className="ob-lane-icon"><Icon size={15} /></span>
            <span className="ob-lane-copy"><span className="ob-lane-from">{from}</span><span className="ob-lane-who">{who}</span></span>
            <LevelBars testId={`permission-meter-${kind}`} height={16} source="illustration" paused={speaking !== kind}
              stillBars={active.includes(kind)} onPhraseEnd={active.includes(kind) ? handOff : undefined} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** A day in the calendar, and the note that already knows the meeting's name and who's in it */
function CalendarArt() {
  const people = ['Ann Lee', 'Bo Park', t('You')]
  return (
    <div className="ob-scene ob-calendar">
      <div className="ob-card ob-day">
        <div className="ob-card-head"><CalendarDays size={12} />{t('Today')}</div>
        <div className="ob-hours">
          {['9:00', '10:00', '11:00', '12:00'].map((h) => <span key={h} className="ob-hour">{h}</span>)}
          <span className="ob-event"><span className="ob-event-title">{t('Design review')}</span><span className="ob-event-time">10:00</span></span>
        </div>
      </div>
      <div className="ob-card ob-meeting-note">
        <p className="ob-note-meta"><CalendarDays size={11} />{t('Today, 10:00')}</p>
        <p className="ob-doc-title">{t('Design review')}</p>
        <ul className="ob-people">{people.map((p, i) => <li key={p} style={d(i)}><span>{p.slice(0, 1)}</span>{p}</li>)}</ul>
        <span className="ob-skeleton" /><span className="ob-skeleton ob-skeleton-short" />
      </div>
    </div>
  )
}

export function GranolaArt({ status }: { status?: GranolaStatus }) {
  const result = status?.result
  const progress = result ? result.added + result.skipped + result.failures.length : 0
  return <div className="ob-scene"><div className="ob-card ob-import-list">
    <div className="ob-card-head"><Logo size={16} />{t('Your meetings')}<span role="status">{result && (status.phase === 'idle'
      ? t('Added {count} meetings', { count: result.added })
      : t('{current} of {count}', { current: progress, count: result.total }))}</span></div>
    {status?.recent.length ? <ul>{status.recent.map(meeting => <li key={meeting.id} className="ob-import-row">
      <FileText size={16} aria-hidden="true" /><span title={meeting.title}>{meeting.title}</span><Check size={15} aria-hidden="true" />
    </li>)}</ul> : <div className="ob-import-empty"><FileText size={14} aria-hidden="true" /><p>{t('Imported meetings will appear here.')}</p></div>}
  </div></div>
}

/** A still example of the reminder that appears when a call starts. */
function NoticeArt() {
  return (
    <div className="ob-scene ob-notice">
      <div className="ob-prompt" data-testid="notice-art">
        <AppIcon onboarding className="ob-prompt-icon" />
        <span className="ob-prompt-copy"><span className="ob-prompt-label">{t('Take notes?')}</span><span className="ob-prompt-title">{t('{app} call', { app: 'Zoom' })}</span></span>
        <span className="ob-prompt-button">{t('Start recording')}</span>
        <X size={13} className="ob-prompt-close" />
      </div>
    </div>
  )
}

/** Why Accessibility: the names the call shows, and the same lines turning from Them into those names */
export function SpeakerNamesArt() {
  const lines: { who?: string; text: string }[] = [
    { who: nina.name, text: t("I'll send a draft by Friday.") },
    { text: t("I'll review it that afternoon.") },
    { who: maya.name, text: t('Then I can get the final copy ready for Tuesday.') },
  ]
  return (
    <div data-testid="speaker-names-art" className="ob-scene ob-names">
      <CallWindow />
      <div className="ob-card ob-transcript">
        {lines.map((line, i) => <p key={i} className="ob-turn">
          {line.who ? <b className="ob-swap" style={d(i)}><span className="ob-swap-from">{t('Them')}</span><span className="ob-swap-to">{line.who}</span></b>
            : <b>{t('You')}</b>}
          {line.text}
        </p>)}
      </div>
    </div>
  )
}

type DictationStep = { phase: 'rest' | 'held' | 'finishing' | 'typed'; view: DictationView; ms: number }

export function dictationDemo() {
  const examples = [t("I'll send it today."), t('Can we meet at ten?'), t("I'm on my way.")]
  const segmenter = new Intl.Segmenter(language(), { granularity: 'word' })
  return examples.flatMap(text => dictationSteps(text, segmenter).map(step => ({ ...step, text })))
}

/** Reveal the translated example at word boundaries, including in languages without spaces. */
function dictationSteps(text: string, segmenter: Intl.Segmenter): DictationStep[] {
  const words = [...segmenter.segment(text)].filter(word => word.isWordLike)
  const prefix = (part: number) => text.slice(0, words[Math.round(words.length * part)]?.index).trimEnd()
  const first = prefix(1 / 3), second = prefix(2 / 3)
  const listening = (words: string, previous: string, ms: number, paused = false): DictationStep => ({
    phase: 'held', view: { state: 'listening', words, held: previous.length, paused }, ms,
  })
  return [
    { phase: 'rest', view: { state: 'starting' }, ms: 900 },
    listening('', '', 360),
    listening(first, '', 600),
    listening(second, first, 600),
    listening(second, first, 540, true),
    listening(text, second, 660),
    listening(text, second, 480, true),
    { phase: 'finishing', view: { state: 'finishing' }, ms: motion.micro + motion.surface + motion.micro },
    { phase: 'typed', view: { state: 'starting' }, ms: 2100 },
  ]
}

/** Use the live pill in illustration mode. No microphone or dictation session is started. */
export function DictationArt({ shortcut }: { shortcut: string }) {
  const reduced = useReducedMotion()
  const keys = shortcutLabel(shortcut, onMac())
  const steps = useMemo(dictationDemo, [language()])
  const [index, setIndex] = useState(0)
  const still = reduced || !keys
  const step = steps[still ? 0 : index]
  useEffect(() => {
    if (still) { setIndex(0); return }
    const timer = setTimeout(() => setIndex(i => (i + 1) % steps.length), step.ms)
    return () => clearTimeout(timer)
  }, [step, steps, still])
  const phase = still ? 'still' : step.phase
  return (
    <div data-testid="dictation-art" data-phase={phase} className="ob-scene ob-dictation">
      <div className="ob-card ob-dictation-field">
        <p style={phase === 'typed' ? { animationDelay: `${step.ms - motion.base}ms` } : undefined}>
          {still || phase === 'typed' ? <span>{step.text}<i /></span> : <i />}
        </p>
      </div>
      <div className="ob-dictation-pill"><DictationPill view={step.view} illustration /></div>
      {keys && <div className="ob-dictation-keys"><ShortcutKeys value={keys} /></div>}
    </div>
  )
}

/** Where to click in System Settings: its pane with Yogurt in the list, the switch turning on, and + for when it isn't listed */
export function SettingsWindowArt({ pane, section }: { pane: string; section?: string }) {
  return (
    <div data-testid="settings-window-art" className="ob-settings">
      <div className="ob-settings-side">
        <span className="ob-settings-dots"><i /><i /><i /></span>
        {[0, 1, 2, 3, 4, 5].map((k) => <span key={k} className="ob-settings-nav" data-current={k === 4} />)}
      </div>
      <div className="ob-settings-pane">
        <p className="ob-settings-title">{pane}</p>
        {section && <p className="ob-settings-section">{section}</p>}
        <div className="ob-settings-list">
          <div className="ob-settings-row ob-settings-other"><span className="ob-app-icon" /><span className="ob-app-name" /><span className="ob-switch" /></div>
          <div className="ob-settings-row ob-settings-yogurt">
            <AppIcon onboarding className="ob-app-icon ob-app-yogurt" />
            <span className="ob-settings-app">Yogurt</span>
            <span className="ob-switch ob-switch-on" />
          </div>
          <div className="ob-settings-tools"><Plus size={11} /><span className="ob-settings-minus" /></div>
        </div>
      </div>
    </div>
  )
}

export { DownloadBlob as ReadyArt } from './DownloadBlob'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DictationView } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { LoaderCircle } from '../components/Icons'
import { LevelBars } from '../components/LevelBars'

const RATE = 16000

/**
 * Send microphone audio to main in small 16 kHz mono chunks from the start of capture, including speech over the start cue.
 */
async function openMic(signal: AbortSignal): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
  const stopTracks = () => { for (const track of stream.getTracks()) track.stop() }
  if (signal.aborted) { stopTracks(); return }
  signal.addEventListener('abort', stopTracks, { once: true })
  const ctx = new AudioContext({ sampleRate: RATE })
  signal.addEventListener('abort', () => { void ctx.close() }, { once: true })
  const source = ctx.createMediaStreamSource(stream)
  // 1024 samples: 64 ms a piece, for a responsive level meter
  const node = ctx.createScriptProcessor(1024, 1, 1)
  node.onaudioprocess = (e) => {
    const samples = new Float32Array(e.inputBuffer.getChannelData(0))
    window.yogurt.dictation.audio(samples, performance.timeOrigin + performance.now() - samples.length * 1000 / RATE)
  }
  source.connect(node); node.connect(ctx.destination)
  signal.addEventListener('abort', () => { node.disconnect(); source.disconnect() }, { once: true })
}

/** The dictation pill: the recording meter and microphone for the current dictation */
export function Dictation() {
  const [view, setView] = useState<DictationView>({ state: 'hidden' })
  useEffect(() => window.yogurt.dictation.onView(setView), [])
  useEffect(() => {
    let mic: AbortController | undefined
    const off = window.yogurt.dictation.onListen((on) => {
      if (!on) { mic?.abort(); mic = undefined; return }
      if (mic) return
      const current = mic = new AbortController()
      void openMic(current.signal).catch((error: unknown) => {
        if (current.signal.aborted) return
        current.abort(); mic = undefined
        window.yogurt.dictation.micError(error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name))
      })
    })
    return () => { off(); mic?.abort() }
  }, [])

  return <DictationPill view={view} />
}

export function DictationPill({ view }: { view: DictationView }) {
  const stage = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (view.state !== 'error' || !stage.current) return
    const el = stage.current
    const observer = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect()
      window.yogurt.dictation.size(view.problem, width, height)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [view])
  if (view.state === 'hidden') return null
  let note: string | undefined
  if (view.state === 'error') {
    switch (view.problem) {
      case 'microphone-blocked': note = t('Allow microphone access to dictate.'); break
      case 'microphone-device': note = t('Check your microphone and try again.'); break
      case 'model': note = t('Finish speech model setup in Yogurt.'); break
      case 'clipboard': note = t('Couldn’t copy. Try again.'); break
      case 'read': note = t("Couldn't hear that. Try again."); break
    }
  }
  return <div className="dictation-stage" ref={stage} style={view.state === 'error' ? { maxWidth: view.maxWidth } : undefined}>
    <div className="widget-pill dictation-capsule" data-testid="dictation-pill" data-state={view.state} role="status"
      aria-label={note ? undefined : view.state === 'listening' ? t('Listening…') : t('Finishing…')}>
      {note
        ? <p className="dictation-note" data-testid="dictation-note">{note}</p>
        : <span className="dictation-meter" aria-hidden="true">
            <LevelBars testId="dictation-wave" source="dictation" height={16} />
            {view.state !== 'listening' && <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" />}
          </span>}
      {view.state === 'error' && view.problem === 'microphone-blocked' && <button className="dictation-pill-action" onClick={() => { void window.yogurt.permissions.open('mic') }}>{t('Open Settings')}</button>}
      {view.state === 'error' && view.problem === 'model' && <button className="dictation-pill-action" onClick={() => window.yogurt.nav.go('')}>{t('Open Yogurt')}</button>}
    </div>
  </div>
}

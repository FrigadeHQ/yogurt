import { useEffect, useRef, useState } from 'react'
import type { DictationView } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { Logo } from '../components/Logo'

const RATE = 16000
const BARS = 5

/**
 * The microphone, at 16 kHz mono (Chromium resamples), sent to the main process in small pieces; level() gets how loud
 * each piece was, for the bars. Echo cancellation off: nothing is playing back, and it dulls a voice close to the mic.
 */
async function openMic(level: (v: number) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
  const ctx = new AudioContext({ sampleRate: RATE })
  const source = ctx.createMediaStreamSource(stream)
  // 1024 samples: 64 ms a piece, so the words keep up and the bars move smoothly
  const node = ctx.createScriptProcessor(1024, 1, 1)
  node.onaudioprocess = (e) => {
    const samples = new Float32Array(e.inputBuffer.getChannelData(0))
    window.yogurt.dictation.audio(samples)
    let sum = 0
    for (const s of samples) sum += s * s
    level(Math.min(1, Math.sqrt(sum / samples.length) * 9))
  }
  source.connect(node); node.connect(ctx.destination)
  return () => { node.disconnect(); source.disconnect(); for (const track of stream.getTracks()) track.stop(); void ctx.close() }
}

/** The dictation pill: Yogurt's mark, the voice's level, and the words as they come (main/dictation) */
export function Dictation() {
  const [view, setView] = useState<DictationView>({ state: 'listening', text: '' })
  const [bars, setBars] = useState<number[]>(() => Array(BARS).fill(0))
  const levels = useRef<number[]>(Array(BARS).fill(0))
  useEffect(() => { document.documentElement.classList.add('dictation') }, [])
  useEffect(() => window.yogurt.dictation.onView(setView), [])
  useEffect(() => {
    let close: (() => void) | undefined
    let wanted = false
    const off = window.yogurt.dictation.onListen((on) => {
      wanted = on
      if (!on) { close?.(); close = undefined; levels.current = Array(BARS).fill(0); setBars(levels.current); return }
      if (close) return
      openMic((v) => {
        // the newest level enters in the middle and spreads outwards, like a voice
        const l = levels.current
        levels.current = [l[1], l[2] * 0.6 + v * 0.4, v, l[2] * 0.6 + v * 0.4, l[3]].map((x) => x * 0.92)
        levels.current[2] = v
        setBars(levels.current)
      }).then((c) => { if (wanted) close = c; else c() }, (e: Error) => window.yogurt.dictation.micError(e.message))
    })
    return () => { off(); close?.() }
  }, [])

  const mac = window.yogurt.platform === 'darwin'
  const note = view.state === 'copied'
    ? (view.reason === 'no-permission' ? t('Copied. Let Yogurt paste for you in Settings → Dictation.') : mac ? t('Copied. Press ⌘V to paste.') : t('Copied. Press Ctrl+V to paste.'))
    : view.state === 'error' ? t("Couldn't hear that. Try again.") : null
  const words = view.text || (view.state === 'listening' ? t('Listening…') : '')
  return (
    <div className="dictation-stage">
      <div className="dictation-pill" data-testid="dictation-pill" data-state={view.state} aria-live="polite">
        <Logo size={18} className="dictation-mark" />
        <div className="dictation-bars" aria-hidden="true">
          {bars.map((b, i) => <span key={i} style={{ transform: `scaleY(${0.18 + b * 0.82})` }} />)}
        </div>
        {note
          ? <p className="dictation-note" data-testid="dictation-note">{note}</p>
          : <p className="dictation-words" data-testid="dictation-words" data-empty={!view.text}><span>{words}</span></p>}
      </div>
    </div>
  )
}

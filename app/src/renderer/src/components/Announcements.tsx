import { ActionTooltip } from './ActionTooltip'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { t } from '../../../shared/i18n'
import { shortcutLabel } from '../../../shared/dictation'
import { DictationPill } from '../windows/Dictation'
import { ShortcutKeys } from './ShortcutKeys'
import { onMac } from '../keys'
import { advanceAnnouncement } from '../announcementMotion'
import { createTracer } from '../askTracer'
import { TRACER_LAP_MS } from '../../../shared/askTracer'
import { ArrowLeft, FileText, Play, X } from './Icons'
import { IOS_BETA_URL } from '../../../shared/companion'
import { Logo } from './Logo'
import { toasts } from './TrashToast'

export type Announcement = { id: string; title: string; body: string; /** not shown by the quiet layout, where the card itself is the link */ action?: string; art?: ReactNode; layout?: 'illustration' | 'media' | 'plain' | 'compact' | 'quiet'; open(): void; dismiss(): void | Promise<void> }

export function ImportAnnouncementArt() {
  return <div className="announcement-import"><span className="meeting-identity"><FileText size={16} /></span>
    <ArrowLeft size={16} className="announcement-import-arrow" /><Logo size={32} />
  </div>
}

export function DictationAnnouncementArt({ shortcut }: { shortcut: string }) {
  return <div className="announcement-dictation"><DictationPill view={{ state: 'starting' }} illustration />
    {shortcut && <ShortcutKeys value={shortcutLabel(shortcut, onMac())} />}
  </div>
}

/** The Ask box's light, run once around the card it sits in when the pointer comes over it. Draws nothing itself. */
function HoverTracer() {
  const mark = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const card = mark.current!.closest<HTMLElement>('.announcement-card')!
    // a small card is a short lap: slower than the composer's, so the light is seen travelling
    const tracer = createTracer(card, 9, TRACER_LAP_MS * 1.8)
    const enter = () => { if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) tracer.play() }
    card.addEventListener('pointerenter', enter); card.addEventListener('pointerleave', tracer.stop)
    return () => { card.removeEventListener('pointerenter', enter); card.removeEventListener('pointerleave', tracer.stop); tracer.dispose() }
  }, [])
  return <span ref={mark} hidden />
}

export function AnnouncementCard({ item, dismiss }: { item: Announcement; dismiss(): void }) {
  const layout = item.layout ?? 'illustration'
  return <article className="announcement-card" data-layout={layout} data-announcement={item.id} aria-label={item.title}>
    {layout === 'illustration' && <div className="announcement-art" aria-hidden="true">{item.art}</div>}
    {layout === 'media' && <ActionTooltip><button type="button" className="announcement-media" onClick={item.open} aria-label={item.action}><span aria-hidden="true">{item.art}<span className="announcement-play"><Play size={18} /></span></span></button></ActionTooltip>}
    {layout === 'quiet'
      // the whole card is the link: the title is the button, stretched over the card (the dismiss button sits above it)
      ? <div className="announcement-copy"><h2><button type="button" className="announcement-whole" onClick={item.open}>{item.title}</button></h2><p>{item.body}</p><HoverTracer /></div>
      : <div className="announcement-copy"><h2>{item.title}</h2>
        <p>{item.body}</p><button type="button" className="announcement-action text-action" onClick={item.open}>{item.action}</button>
      </div>}
    <ActionTooltip><button type="button" className="announcement-dismiss" aria-label={t('Dismiss {title}', { title: item.title })} onClick={dismiss}><X size={14} /></button></ActionTooltip>
  </article>
}

/** Keep the first two eligible IDs for this session; dismissing one never admits overflow. */
export function admitAnnouncements(admitted: Set<string>, dropped: Set<string>, cards: Announcement[]) {
  for (const { id } of cards) {
    if (admitted.has(id) || dropped.has(id)) continue
    if (admitted.size < 2) admitted.add(id)
    else { dropped.add(id); console.info('Announcement queue limited to two per session; dropped:', id) }
  }
  return cards.filter(card => admitted.has(card.id))
}

export function AnnouncementDeck({ cards, covered }: { cards: Announcement[]; covered: boolean }) {
  const [dismissed, setDismissed] = useState<string[]>([])
  const [departing, setDeparting] = useState<Announcement[] | null>(null)
  const root = useRef<HTMLElement>(null)
  const busy = useRef(false)
  const alive = useRef(true)
  const transition = useRef<ReturnType<typeof advanceAnnouncement> | null>(null)
  const focusNext = useRef(false)
  const admitted = useRef(new Set<string>())
  const dropped = useRef(new Set<string>())
  const deck = departing ?? admitAnnouncements(admitted.current, dropped.current, cards).filter(card => !dismissed.includes(card.id))
  useEffect(() => { alive.current = true; return () => { alive.current = false; transition.current?.cancel() } }, [])
  useLayoutEffect(() => {
    if (!focusNext.current || covered) { focusNext.current = false; return }
    focusNext.current = false
    const target = root.current?.querySelector<HTMLButtonElement>('.announcement-dismiss') ?? document.querySelector<HTMLButtonElement>('.setup-checklist-trigger,.corner-trigger')
    target?.focus({ preventScroll: true })
  }, [departing, covered])
  const dismiss = async () => {
    if (busy.current || covered || !deck.length) return
    busy.current = true
    const current = deck[0], restoreFocus = !!root.current?.contains(document.activeElement)
    // Hold the current queue while the persisted dismissal notifies its subscribers.
    flushSync(() => setDeparting(deck))
    try {
      await current.dismiss()
      if (!alive.current) return
      const host = root.current!
      const front = host.querySelector<HTMLElement>('.announcement-front')!
      transition.current = advanceAnnouncement(front, host.querySelector('.announcement-reveal'), host.querySelector('.announcement-incoming'), [...host.querySelectorAll<HTMLElement>('.announcement-edge')], window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      await transition.current.finished
      if (!alive.current) return
      focusNext.current = restoreFocus && (document.activeElement === document.body || !!root.current?.contains(document.activeElement))
      flushSync(() => { setDismissed(ids => [...ids, current.id]); setDeparting(null) })
    } catch {
      if (alive.current) { setDeparting(null); toasts.add({ type: 'error', title: t("Couldn't save your changes") }) }
    } finally { transition.current?.cancel(); transition.current = null; busy.current = false }
  }
  if (!deck.length) return null
  const depth = Math.min(1, deck.length - 1)
  return <section ref={root} className="announcement-slot" aria-label={t('Announcements')} data-covered={covered} inert={covered} style={{ '--announcement-depth': depth } as CSSProperties}>
    <div className="announcement-frame">
    {Array.from({ length: depth }, (_, i) => <div key={i} className="announcement-edge" data-layer={i + 1} aria-hidden="true" style={{ '--layer': i + 1, '--edge-opacity': .72 } as CSSProperties} />)}
    <div className="announcement-front" inert={!!departing}><AnnouncementCard item={deck[0]} dismiss={dismiss} /></div></div>
    {departing && deck[1] && <div className="announcement-advance" aria-hidden="true" inert><div className="announcement-reveal"><div className="announcement-incoming"><AnnouncementCard item={deck[1]} dismiss={() => {}} /></div></div></div>}
  </section>
}

export function Announcements({ covered = false }: { covered?: boolean }) {
  const [visible, setVisible] = useState<{ granola: boolean; dictation: { shortcut: string } | null; iosBeta: boolean } | null>(null)
  const cleared = useRef(new Set<string>())
  useEffect(() => {
    let sequence = 0
    const refresh = () => {
      const token = ++sequence
      void Promise.all([window.yogurt.granola.offer().catch(() => false), window.yogurt.dictation.offer().catch(() => null), window.yogurt.companion.betaOffer().catch(() => false)])
        .then(([granola, dictation, iosBeta]) => { if (token === sequence) setVisible({ granola, dictation, iosBeta }) })
    }
    const off = window.yogurt.granola.onChange(refresh), meetings = window.yogurt.meetings.onChange(refresh), dictation = window.yogurt.dictation.onSettings(refresh)
    refresh()
    return () => { sequence++; off(); meetings(); dictation() }
  }, [covered])
  const clear = async (id: 'granola' | 'dictation') => {
    await window.yogurt[id].dismiss()
    cleared.current.add(id)
    setVisible(current => current && { ...current, [id]: id === 'granola' ? false : null })
  }
  const open = async (id: 'granola' | 'dictation', route: string) => {
    try { await clear(id); window.yogurt.nav.go(route) }
    catch { toasts.add({ type: 'error', title: t("Couldn't save your changes") }) }
  }
  if (visible === null) return null
  const cards: Announcement[] = []
  if (visible.dictation && !cleared.current.has('dictation')) cards.push({ id: 'dictation', title: t('Dictate anywhere'), body: t('Talk instead of type in any app.'), action: t('Try dictation'),
    art: <DictationAnnouncementArt shortcut={visible.dictation.shortcut} />, open: () => open('dictation', '/settings/dictation'), dismiss: () => clear('dictation'),
  })
  if (visible.granola && !cleared.current.has('granola')) cards.push({ id: 'granola', title: t('Use Granola?'), body: t('Connect Granola to bring your meetings into Yogurt.'), action: t('Import now'), art: <ImportAnnouncementArt />,
    open: () => open('granola', '/settings/import'), dismiss: () => clear('granola'),
  })
  const clearBeta = async () => {
    await window.yogurt.companion.betaDismiss()
    cleared.current.add('iosBeta')
    setVisible(current => current && { ...current, iosBeta: false })
  }
  if (visible.iosBeta && !cleared.current.has('iosBeta')) cards.push({ id: 'iosBeta', title: t('Join the iOS beta'), body: t('Record meetings away from your computer with Yogurt for iPhone and Apple Watch.'), layout: 'quiet',
    open: () => { window.open(IOS_BETA_URL, '_blank', 'noopener'); void clearBeta().catch(() => {}) }, dismiss: clearBeta,
  })
  return <AnnouncementDeck cards={cards} covered={covered} />
}

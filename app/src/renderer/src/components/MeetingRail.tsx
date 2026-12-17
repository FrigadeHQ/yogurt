import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { meetingAt, type MeetingLayout } from '../meetingLayout'
import { t } from '../../../shared/i18n'
import { railBuckets, railStart, type MeetingRail as Rail } from '../../../shared/meetingRail'
import { visibleFocus } from '../focusNavigation'
import { useLanguage } from '../i18n'
import { useReducedMotion } from '../motion'
import { fullTicks, monthLabel, RAIL_CARD_MS, RAIL_TIMING, railActivity, railCard, railMovement, railKey, railVisible, railWindow, TICK_PITCH, tickName, ticksOnScreen, tickStep, railWeekStart } from '../meetingRail'

type ListDays = { month: number; labelled: boolean; first: number; last: number; top: number; bottom: number; listHeight: number; screen: number; outset: number }
type RailProps = {
  root: HTMLElement
  day: string
  failed?: boolean
  onJump: (at: number, id: string, individual: boolean) => void
}

/** Hide the rail when the margin cannot fit it clear of row actions and the scrollbar. */
function railOutset(root: HTMLElement, row: HTMLElement) {
  const scrollbar = root.offsetWidth - root.clientWidth
  const margin = Math.floor((root.getBoundingClientRect().width - scrollbar - row.getBoundingClientRect().width) / 2)
  const clearance = Math.max(0, 10 - scrollbar)
  if (margin < 24 + clearance) return 0
  return Math.max(24, margin - 16)
}

/** Measure the full history, even if a fast scroll is still fetching the visible cards. */
function useListDays(root: HTMLElement, layout: MeetingLayout) {
  const [days, setDays] = useState<ListDays>()
  useLayoutEffect(() => {
    const section = root.querySelector<HTMLElement>('.meeting-history')
    if (!section) return
    const style = getComputedStyle(root)
    const band = parseFloat(style.getPropertyValue('--month-band'))
    const cover = parseFloat(style.scrollPaddingTop)
    const { slots } = layout
    let outset = 0
    const measure = () => {
      const view = root.getBoundingClientRect()
      if (!view.height) return
      const y = view.top - section.getBoundingClientRect().top
      const labelled = slots[0].heading <= y + cover
      const top = meetingAt(slots, y + (labelled ? band : 0))
      const bottom = meetingAt(slots, y + view.height)
      const next = {
        month: slots[top.index].at, labelled, first: top.index, last: Math.max(top.index, bottom.index - Number(bottom.inGap)),
        top: top.position, bottom: bottom.position, listHeight: root.scrollHeight, screen: root.clientHeight, outset,
      }
      setDays(current => current && (Object.keys(next) as (keyof ListDays)[]).every(k => next[k] === current[k]) ? current : next)
    }
    const update = () => {
      const row = section.querySelector<HTMLElement>('.native-meeting-row')
      if (row) outset = railOutset(root, row)
      measure()
    }
    const resize = new ResizeObserver(update)
    update()
    root.addEventListener('meetingjump', measure)
    // A thumb drag can cross a month in a single frame. Paint its label with the rows.
    const scroll = () => flushSync(measure)
    root.addEventListener('scroll', scroll, { passive: true })
    resize.observe(root)
    resize.observe(section)
    return () => { root.removeEventListener('meetingjump', measure); root.removeEventListener('scroll', scroll); resize.disconnect() }
  }, [root, layout])
  return days
}

export function MeetingDates({ root, layout, day, failed, onJump }: RailProps & { layout: MeetingLayout }) {
  const lang = useLanguage()
  const weekStart = useMemo(() => railWeekStart(lang), [lang])
  const previous = useRef<Rail['unit']>(undefined)
  const rail = useMemo(() => railBuckets(layout.slots, weekStart, previous.current), [layout, weekStart])
  useLayoutEffect(() => { previous.current = rail.unit }, [rail])
  const days = useListDays(root, layout)
  const [visible, setVisible] = useState(false)
  const [activity] = useState(() => railActivity(setVisible))
  if (!days) return null
  const eligible = days.outset > 0 && railVisible({ rail, ...days })
  return <div className="meeting-dates" data-visible={eligible ? visible : undefined} style={{
    '--pane-height': `${days.screen}px`, '--rail-outset': `${days.outset}px`,
    '--rail-fade': `${visible ? RAIL_TIMING.fadeIn : RAIL_TIMING.fadeOut}ms`,
  } as CSSProperties}>
    <div className="meeting-month" aria-hidden="true" data-shown={days.labelled}>
      <span>{monthLabel(days.month)}</span>
    </div>
    {eligible && <MeetingRail rail={rail} weekStart={weekStart} days={days} root={root} day={day}
      failed={failed} onJump={onJump} activity={activity} />}
  </div>
}

const INTENT = 100, AFTER_SCROLL = 200, AFTER_DRAG = 500

/** One scrub surface, one keyboard tab stop. Only activation moves the list. */
function MeetingRail({ rail, weekStart, days, root, day, failed, onJump, activity }: RailProps & {
  rail: Rail; weekStart: number; days: ListDays; activity: ReturnType<typeof railActivity>
}) {
  const { buckets, unit } = rail
  const lang = useLanguage()
  const reduced = useReducedMotion()
  const marks = useMemo(() => {
    const most = Math.max(...buckets.map(bucket => bucket.count))
    return buckets.map((bucket, i) => {
      const start = railStart(bucket, buckets[i - 1], unit, weekStart)
      const length = unit === 'meeting' ? 5.5 : 5.5 + (tickStep(bucket.count, most) - 1) * 2
      return { label: tickName(bucket, unit), length, start }
    })
  }, [buckets, unit, weekStart, lang, day])
  const [first, last] = ticksOnScreen(rail, days)!
  const [focus, setFocus] = useState<string>()
  const [pointer, setPointer] = useState<number>()
  const [open, setOpen] = useState(false)
  const [pressed, setPressed] = useState<string>()
  const { offset: follow, size, limit } = railWindow(rail, days.top, days.bottom)
  const offset = reduced ? Math.round(follow) : follow
  const { start, end } = fullTicks(offset, size)
  const list = useRef<HTMLDivElement>(null)
  const intent = useRef<ReturnType<typeof setTimeout>>(undefined)
  const quietUntil = useRef(0)
  const focused = buckets.findIndex(b => b.id === focus)
  const stop = Math.min(end, Math.max(start, focused < 0 ? first : focused))
  const held = pressed == null ? -1 : buckets.findIndex(b => b.id === pressed)
  // Target the closest tick whose centre is still inside the window.
  const atPointer = (y: number) => offset + Math.min(size - 1, Math.max(0, y - .5))
  const cursor = held >= 0 ? held : pointer != null ? atPointer(pointer) : open ? focused : -1
  const index = Math.round(cursor)
  const shown = useRef({ index: 0, y: 0 })
  if (index >= 0 && (held < 0 || index !== shown.current.index)) {
    shown.current = { index, y: Math.round(((reduced ? index : cursor) - offset + .5) * TICK_PITCH) }
  }
  const bucket = buckets[shown.current.index] ?? buckets[0]
  const card = useMemo(() => railCard(bucket, unit), [bucket, unit, lang, day])
  const expanded = open && index >= 0
  const cancel = () => { clearTimeout(intent.current); intent.current = undefined }
  const close = () => { cancel(); setPressed(undefined); setOpen(false); setPointer(undefined) }
  const jump = (i: number) => {
    const b = buckets[i]
    cancel()
    setPressed(b.id)
    onJump(b.newest, b.id, unit === 'meeting')
  }
  const preview = (y: number) => {
    if (pressed != null || performance.now() < quietUntil.current) return
    setPointer(y)
    if (open || intent.current) return
    intent.current = setTimeout(() => { intent.current = undefined; setOpen(true) }, INTENT)
  }
  const keyboard = (i: number) => {
    cancel()
    setPointer(undefined)
    setFocus(buckets[i].id)
    setOpen(performance.now() >= quietUntil.current)
  }

  // If the list is scrolled with keyboard focus on the rail, keep its one tab stop in view.
  useLayoutEffect(() => {
    const column = list.current
    if (focus != null && focused !== stop && column?.contains(document.activeElement)) {
      column.querySelectorAll('button')[stop]?.focus({ preventScroll: true })
    }
  }, [focus, focused, stop])
  useLayoutEffect(() => { if (failed && pressed != null) close() }, [failed, pressed])

  useLayoutEffect(() => { activity.hold('preview', expanded) }, [activity, expanded])

  // The first move can land directly on a hidden tick. Read it on the list so the
  // preview works without another move or a transparent surface intercepting clicks.
  const trackPointer = useEffectEvent((e: PointerEvent) => {
    if (e.pointerType === 'touch' || !list.current) return
    const box = list.current.getBoundingClientRect()
    const near = box.width > 0 && e.type !== 'pointerleave' &&
      (document.documentElement.dir === 'rtl' ? e.clientX <= box.right + 8 : e.clientX >= box.left - 8)
    activity.hold('pointer', near)
    if (near && e.clientX >= box.left && e.clientX < box.right && e.clientY >= box.top && e.clientY < box.bottom) {
      if (!e.buttons) preview((e.clientY - box.top) / TICK_PITCH)
      return
    }
    if (held >= 0 && !e.buttons) return
    if (held < 0 && pointer == null && !intent.current) return
    if (focused >= 0 && document.activeElement?.matches(visibleFocus)) keyboard(focused)
    else close()
  })

  useEffect(() => {
    const column = list.current!
    const scrolled = () => { quietUntil.current = Math.max(quietUntil.current, performance.now() + AFTER_SCROLL); close() }
    const dragged = () => { quietUntil.current = performance.now() + AFTER_DRAG; close() }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    const release = () => activity.hold('drag', false)
    const reset = () => { activity.hold('pointer', false); release(); close() }
    const listeners = new AbortController()
    const options = { passive: true, signal: listeners.signal }
    const moved = railMovement(root.scrollTop)
    root.addEventListener('scroll', () => { if (moved(root.scrollTop)) { activity.scroll(); scrolled() } }, options)
    root.addEventListener('meetingjump', scrolled, options)
    column.addEventListener('wheel', scrolled, options)
    root.addEventListener('pointerenter', trackPointer, options)
    root.addEventListener('pointermove', trackPointer, options)
    root.addEventListener('pointerleave', trackPointer, options)
    // A press can end outside both the ticks and the list.
    window.addEventListener('pointerup', release, { ...options, capture: true })
    window.addEventListener('pointercancel', reset, { ...options, capture: true })
    window.addEventListener('dragend', dragged, options)
    window.addEventListener('keydown', escape, options)
    window.addEventListener('blur', reset, options)
    return () => { listeners.abort(); cancel(); activity.dispose() }
  }, [root, activity])

  return <nav className="meeting-rail" aria-label={t('Meeting dates')}
    onFocus={() => activity.hold('focus', true)}
    onBlur={e => {
      if (e.currentTarget.contains(e.relatedTarget)) return
      activity.hold('focus', false)
      setFocus(undefined)
      close()
    }}
    style={{ '--rail-height': `${size * TICK_PITCH}px`, '--rail-pitch': `${TICK_PITCH}px` } as CSSProperties}>
    <div ref={list} className="meeting-rail-ticks" data-scrubbing={pointer != null}
      onPointerDown={e => {
        if (e.button !== 0) return
        activity.hold('drag', true)
        e.preventDefault()
        cancel()
        const y = (e.clientY - e.currentTarget.getBoundingClientRect().top) / TICK_PITCH
        setPressed(buckets[Math.round(atPointer(y))].id)
      }}
      onClick={e => {
        if (e.detail) jump(held >= 0 ? held : Math.round(atPointer((e.clientY - e.currentTarget.getBoundingClientRect().top) / TICK_PITCH)))
      }}
      onKeyDown={e => {
        if (e.altKey || e.metaKey || e.ctrlKey) return
        if (e.key === 'Enter' || e.key === ' ') { setPressed(buckets[stop].id); return }
        const next = railKey(e.key, stop, size, offset)
        if (next === undefined) return
        e.preventDefault(); e.stopPropagation()
        if (next === 'leave') root.focus({ preventScroll: true })
        else list.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
      }}>
      <div className="meeting-rail-track" role="list" style={{ transform: `translateY(${-offset * TICK_PITCH}px)` }}>
        {buckets.map((b, i) => {
          const active = i === index
          const distance = cursor < 0 ? Infinity : Math.abs(i - cursor)
          const strength = reduced ? Number(active) : Math.pow(Math.max(0, 1 - distance / 4.5), 1.6)
          // Grow each tick from its own resting length to the same peak.
          const rest = marks[i].length
          const scale = (rest + (24 - rest) * strength) / 24
          // Ease the end fades out over the final tick so the first and last dates stay legible.
          const top = (i + .5 - offset) / 2.5 + Math.max(0, 1 - offset)
          const bottom = (size + offset - i - .5) / 2.5 + Math.max(0, 1 - (limit - offset))
          const opacity = active ? 1 : Math.max(0, Math.min(1, top, bottom))
          return <span role="listitem" key={b.id} style={{ opacity }} inert={(i < start || i > end) && i !== focused}>
            <button type="button" className="meeting-rail-tick" tabIndex={i === stop ? 0 : -1}
              aria-label={marks[i].label} aria-current={i >= first && i <= last ? 'true' : undefined}
              data-active={active} data-start={marks[i].start} data-pressed={i === held}
              onFocus={e => { if (e.currentTarget.matches(visibleFocus)) keyboard(i) }}
              onClick={e => { if (!e.detail) jump(i) }}>
              <i aria-hidden="true" style={{ transform: i === held ? 'scale(.92,1.5)' : `scaleX(${scale})` }} />
            </button>
          </span>
        })}
      </div>
    </div>
    <div className="meeting-rail-card" style={{ '--rail-y': `${shown.current.y}px`, '--rail-card-ms': `${RAIL_CARD_MS}ms` } as CSSProperties}>
      <RailPreview card={card} open={expanded} scrubbing={pointer != null && held < 0} reduced={reduced} />
    </div>
  </nav>
}

type Card = ReturnType<typeof railCard>
type Line = { text: string; more: boolean }

/** Keep only the trailing lines that the shrinking edge still has to cover. */
function preview(card: Card, previous?: Line[]) {
  const lines = card.lines.map(text => ({ text, more: false }))
  if (card.more) lines.push({ text: card.more, more: true })
  const size = lines.length
  if (previous) lines.push(...previous.slice(size))
  return { card, size, lines, resize: !!previous }
}

function RailPreview({ card, open, scrubbing, reduced }: { card: Card; open: boolean; scrubbing: boolean; reduced: boolean }) {
  const [shown, setShown] = useState(() => preview(card))
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    const resize = wasOpen.current && !reduced && RAIL_CARD_MS > 0
    wasOpen.current = open
    // Open at the correct height and keep the last preview intact during the exit fade.
    if (!open) return
    if (!resize) { setShown(preview(card)); return }
    const update = () => setShown(current => current.card === card ? current : preview(card, current.lines))
    // The tick and anchor follow every move. Skip dates the pointer only passes through.
    if (!scrubbing) return update()
    const timer = setTimeout(update, RAIL_CARD_MS / 3)
    return () => clearTimeout(timer)
  }, [card, open, scrubbing, reduced])

  const { heading, count } = shown.card
  return <div role="tooltip" aria-hidden={!open} data-open={open}>
    <p><strong><bdi>{heading}</bdi></strong>{count && <span>{count}</span>}</p>
    <div className="meeting-rail-lines" data-resize={shown.resize} style={{ '--lines': shown.size } as CSSProperties}
      onTransitionEnd={e => {
        if (e.target === e.currentTarget && shown.lines.length > shown.size) setShown(preview(shown.card))
      }}>
      {shown.lines.map(({ text, more }, i) =>
        <div key={`${i}:${text}`} aria-hidden={i >= shown.size || undefined}>
          {more ? <small>{text}</small> : <bdi>{text}</bdi>}
        </div>)}
    </div>
  </div>
}

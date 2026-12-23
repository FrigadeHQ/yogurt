import { InlineError, ReadError } from '../components/InlineError'
import { meetingStatus } from '../../../shared/meetingStatus'
import { LoadingContent } from '../components/LoadingContent'
import { StartRecording } from '../components/StartRecording'
import { Search, Check, Circle, FileText, Loader, Pause } from '../components/Icons'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { MeetingCard, MeetingCardsRequest, MeetingCursor } from '../../../shared/types'
import { useScrollMemory } from '../useScrollMemory'
import { extendPage, loadAround, meetingCursor, reloadRange, type MeetingPage, type MeetingRange } from '../paging'
import { burst } from '../burst'
import { useMeetingDateJump } from '../meetingDateJump'
import { meetingListTime } from '../../../shared/dates'
import { language, t } from '../../../shared/i18n'
import { dayLabel, daysAgo, timeOf, useDay } from '../dates'
import { useLanguage } from '../i18n'
import { moveMeetingsToTrash, toasts } from '../components/TrashToast'
import { onMeetingPause, readMeetingRows, useMeetingRowMotion } from '../meetingRowMotion'
import { MeetingRow } from '../components/MeetingRow'
import { FolderChip } from '../components/FolderPicker'
import { FolderPill, FolderSlots } from '../components/FolderAppearance'
import { MEETING_DRAG, useOrderedFolders } from '../folders'
import { command, keys, onMac } from '../keys'
import { emptySelection, meetingSelection, meetingTargets, selectsMeeting } from '../meetingSelection'
import { MeetingSelectionBar } from '../components/MeetingSelectionBar'
import { meetingRowPeople, useMyName } from '../components/People'
import { MeetingDates } from '../components/MeetingRail'
import { DAY_HEADING, type MeetingSlot } from '../meetingLayout'
import type { RailRow } from '../../../shared/meetingRail'
import { useMeetingWindow, type MeetingWindow } from '../useMeetingWindow'

const PAGE = 40
const loadedRanges = new Map<string, MeetingRange>()
// The last list read stays for this app session. Coming back shows it at once, where it was left, and the read that follows updates it in place.
const lastLists = new Map<string, { cards: MeetingCard[]; rows?: RailRow[]; more: boolean }>()

export function onMeetingsTop(jump: () => void | (() => void)) {
  let stop: void | (() => void)
  const top = () => { stop?.(); stop = jump() }
  window.addEventListener('yogurt:meetings-top', top)
  return () => { window.removeEventListener('yogurt:meetings-top', top); stop?.() }
}

/** The saved meetings list; the workspace owns the calendar beside it. */
export function Home({ open, openSearch, openFolder, agendaJump, searching, onCalendarGone }: {
  open: (id: string) => void; openSearch: () => void; openFolder?: (id: string) => void; agendaJump?: { at: number }; searching?: boolean; onCalendarGone?: () => void
}) {
  const past = usePastNotes()
  const day = useDay()
  const [emptyActions, setEmptyActions] = useState<HTMLDivElement | null>(null)
  const [listReady, setListReady] = useState(false)
  const [railJump, setRailJump] = useState<{ at: number; id?: string; direct?: true; after: typeof agendaJump }>()
  // A new command supersedes the last rail jump.
  if (railJump && railJump.after !== agendaJump) setRailJump(undefined)
  // A date after today lands on the top of the list.
  useEffect(() => onMeetingsTop(() => setRailJump({ at: Date.now() + 2 * 86_400_000, after: agendaJump })), [agendaJump])
  const history = useMeetingWindow(past, day)
  useMeetingDateJump(railJump ?? agendaJump, history, listReady && !searching)
  return <div data-testid="home" className="native-home">
    <StartRecording testId="new-note" emptyActions={emptyActions} onGone={onCalendarGone} />
    <div className="native-library" ref={past.setRoot} tabIndex={-1}>
      {listReady && past.root && history.layout.slots.length > 0 && <MeetingDates root={past.root} layout={history.layout} day={day}
        failed={past.failed} onJump={(at, id, individual) => setRailJump({ at, id: individual ? id : undefined, direct: true, after: agendaJump })} />}
      <div className="library-page-heading justify-between">
        <h1>{t('Meetings')}</h1>
        <button className="workspace-search home-search" aria-label={t('Search meetings')} onClick={openSearch} aria-haspopup="dialog" aria-keyshortcuts={onMac() ? 'Meta+K' : 'Control+K'} title={`${t('Search meetings')} (${keys('⌘K')})`}>
          <Search size={16} aria-hidden="true" /><span>{t('Search')}</span><kbd aria-hidden="true">{keys('⌘K')}</kbd>
        </button>
      </div>
      {past.failed && !!past.rows?.length && <div className="meeting-history-retry">
        <InlineError testId="meetings-read-error" retry={past.retry} />
      </div>}
      <LoadingContent pending={!past.cards && !past.failed} onReady={() => setListReady(true)}
        testId="meetings-loading" skeleton={<MeetingListLoading />} className="library-load">
        {past.rows?.length ? <PastNotes cards={past.cards!} history={history} day={day} more={false} sentinel={past.setSentinel}
          onOpen={open} openFolder={openFolder} /> :
          <LibraryEmpty testId="past-empty" icon={<FileText size={28} aria-hidden="true" />} title={t('Your notes will show up here')}
            description={t('Your summary appears after you stop recording.')} retry={past.failed ? past.retry : undefined}>
            <div ref={setEmptyActions} />
          </LibraryEmpty>}
      </LoadingContent>
    </div>
  </div>
}

export function LibraryEmpty({ testId, icon, title, description, retry, children }: {
  testId: string; icon: ReactNode; title: string; description: ReactNode; retry?: () => void; children?: ReactNode
}) {
  if (retry) return <ReadError testId="meetings-read-error" retry={retry} className="library-empty" />
  return <section data-testid={testId} className="library-empty empty-state">
    <div className="empty-state-content">
      <div className="empty-tile">{icon}</div>
      <h2>{title}</h2>
      <p>{description}</p>
      {children}
    </div>
  </section>
}

/** Keep a bounded set of detailed cards near the viewport. The compact order
 * provides the whole scroll range, independently of any card request in flight.
 * Folders keep their ordinary next-page control and scroll memory. */
export function usePastNotes(folder?: string, enabled = true) {
  const memoryKey = folder ? `folder/${folder}` : 'meetings'
  const last = lastLists.get(memoryKey)
  const [cards, setCards] = useState(last?.cards)
  const [rows, setRows] = useState(last?.rows)
  const [more, setMore] = useState(last?.more ?? false)
  const [failed, setFailed] = useState(false)
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)
  useEffect(() => { if (cards) lastLists.set(memoryKey, { cards, rows, more }) }, [memoryKey, cards, rows, more])
  const scroll = useScrollMemory<HTMLDivElement>(memoryKey, !!cards)
  const animateRows = useMeetingRowMotion(scroll, memoryKey)
  const attachRoot = useCallback((el: HTMLDivElement | null) => { scroll.current = el; setRoot(el) }, [scroll])
  const shown = useRef(loadedRanges.get(memoryKey) ?? { count: 0 })
  const seq = useRef(0)
  const pageSeq = useRef(0)
  const read = useCallback((o: MeetingCardsRequest) => window.yogurt.meetings.cards(folder ? { ...o, folder } : o), [folder])

  const publish = useCallback((page: MeetingPage<MeetingCard>) => {
    const { cards, newer, more } = page
    shown.current = { count: cards.length, from: newer && cards.length ? meetingCursor(cards[0]) : undefined }
    loadedRanges.set(memoryKey, shown.current)
    setFailed(false)
    setCards(cards)
    setMore(!!folder && more)
  }, [memoryKey, folder])

  const reload = useCallback(() => {
    const mine = ++seq.current
    pageSeq.current++
    void readMeetingRows(() => Promise.all([
      reloadRange(read, shown.current, PAGE),
      folder ? undefined : window.yogurt.meetings.rail(),
    ])).then(([page, order]) => {
      if (mine !== seq.current) return
      pageSeq.current++
      animateRows(page.cards)
      publish(page)
      setRows(order)
    }).catch(() => { if (mine === seq.current) setFailed(true) })
  }, [read, animateRows, publish, folder])

  useEffect(() => {
    if (!enabled) return
    reload()
    // Keep the list up to date during a recording without reloading on every edit.
    const changes = burst(reload, 150, 600)
    const off = window.yogurt.meetings.onChange(changes.changed)
    const offFolders = window.yogurt.folders.onChange(changes.changed)
    const offPause = onMeetingPause((id, paused) => setCards(current => current?.map(card =>
      card.id === id && card.state === 'recording' ? { ...card, paused: paused || undefined } : card)))
    return () => { off(); offFolders(); offPause(); changes.stop(); seq.current++; pageSeq.current++ }
  }, [reload, enabled])

  useEffect(() => {
    if (!sentinel || !root || !more || failed || !cards?.length) return
    const io = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return
      io.disconnect()
      const mine = ++pageSeq.current
      void readMeetingRows(() => extendPage(read, { cards, more, newer: false }, 'older', PAGE)).then(page => {
        if (mine === pageSeq.current) publish(page)
      }).catch(() => { if (mine === pageSeq.current) setFailed(true) })
    }, { root, rootMargin: '800px 0px' })
    io.observe(sentinel)
    return () => io.disconnect()
  }, [sentinel, root, more, failed, cards, read, publish])

  const fetchAround = useCallback((anchor: MeetingCursor, count: number) => {
    const mine = ++pageSeq.current
    void readMeetingRows(() => loadAround(read, anchor, count)).then(page => {
      if (mine === pageSeq.current) publish(page)
    }).catch(() => { if (mine === pageSeq.current) setFailed(true) })
    return () => { pageSeq.current++ }
  }, [publish, read])
  return { cards, rows, root, more, fetchAround, failed, retry: reload, setRoot: attachRoot, setSentinel }
}

/** Delete on a row moves the meeting to the Trash at once (Undo in the note at the bottom) */
export const PastNotes = memo(function PastNotes({ cards, history, day, more, sentinel, onOpen, openFolder, showFolders = true, loading = false }: { loading?: boolean; history?: MeetingWindow; cards: MeetingCard[]; day: string; more: boolean; sentinel: (el: HTMLDivElement | null) => void; onOpen: (id: string) => void; openFolder?: (id: string) => void; showFolders?: boolean }) {
  const lang = useLanguage()
  const me = useMyName()
  const [selection, select] = useReducer(meetingSelection, emptySelection)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false), list = useRef<HTMLElement>(null)
  // A focused control, open menu or drag may outlive its page.
  const held = useRef<MeetingCard | undefined>(undefined)
  const [activePreview, setActivePreview] = useState<string>()
  const dragging = useRef(false)
  const hold = (target: EventTarget) => {
    if (!history || !(target instanceof Element)) return
    const id = target.closest<HTMLElement>('[data-row-id]')?.dataset.rowId
    if (id && held.current?.id !== id) held.current = history.details.get(id)
  }
  useLayoutEffect(() => {
    if (activePreview && history) {
      const index = history.layout.positions.get(activePreview)
      if (index == null || index < history.span.start || index >= history.span.end) setActivePreview(undefined)
    }
    if (!history || !held.current || dragging.current) return
    const row = list.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(held.current.id)}"]`)
    if (!row || !(row.matches(':focus-within, :active') || row.dataset.menuOpen === 'true')) held.current = undefined
  }, [history, activePreview])
  const order = history?.layout.slots ?? cards
  const visible = useMemo(() => order.map(card => card.id), [order])
  // A selected meeting can scroll out of the page without leaving the selection.
  const retained = useRef<Record<string, string[]>>({})
  const memberships = useMemo(() => ({
    ...retained.current, ...Object.fromEntries(cards.map(card => [card.id, (card.folders ?? []).map(folder => folder.id)])),
  }), [cards])
  useLayoutEffect(() => {
    retained.current = Object.fromEntries(selection.ids.map(id => [id, memberships[id] ?? []]))
  }, [selection, memberships])
  const selected = selection.ids.filter(id => visible.includes(id))
  useEffect(() => { select({ type: 'prune', visible }) }, [visible])
  useEffect(() => {
    if (!selected.length) return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable=true],[role="menu"],dialog,[role="dialog"]'))) return
      e.preventDefault(); select({ type: 'clear' })
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [selected.length > 0])
  const trash = async (ids: string[]) => {
    if (pending.current) return
    pending.current = true; setBusy(true)
    const keyboard = !!document.activeElement?.matches(':focus-visible')
    try {
      const done = await moveMeetingsToTrash(ids, undefined, selected.includes(ids[0]))
      select({ type: 'remove', ids: done })
      if (keyboard && done.length) {
        const next = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.native-meeting-link') ?? []).find(row => !done.includes(row.dataset.meetingId!))
        const target = next ?? list.current?.closest<HTMLElement>('.native-library')
        target?.focus()
      }
    } finally { pending.current = false; setBusy(false) }
  }
  const days = useMemo(() => {
    type Entry = MeetingCard | MeetingSlot
    const out: Array<{ key: string; label: string; date?: string; first?: MeetingSlot; cards: Entry[] }> = []
    const items: Entry[] = history ? history.layout.slots.slice(history.span.start, history.span.end) : cards
    if (history && held.current) {
      const i = history.layout.positions.get(held.current.id)
      if (i != null && i < history.span.start) items.unshift(history.layout.slots[i])
      if (i != null && i >= history.span.end) items.push(history.layout.slots[i])
    }
    for (const c of items) {
      const at = meetingListTime(c)
      const key = new Date(at).toDateString()
      if (out.at(-1)?.key === key) out.at(-1)!.cards.push(c)
      else {
        const age = daysAgo(at)
        const date = age >= -1 && age < 7 ? new Date(at).toLocaleDateString(language(), { month: 'short', day: 'numeric' }) : undefined
        out.push({ key, label: dayLabel(at, { weekday: true }), date, first: 'heading' in c ? c : undefined, cards: [c] })
      }
    }
    return out
  }, [cards, day, lang, history])

  const row = (item: MeetingCard | MeetingSlot, index: number, group: Array<MeetingCard | MeetingSlot>) => {
    const slot = 'heading' in item ? item : undefined
    const previous = group[index - 1]
    const style = slot && { height: slot.bottom - slot.top, marginTop: previous && 'bottom' in previous ? slot.top - previous.bottom : 0 }
    const meeting = 'heading' in item ? history?.details.get(item.id) ?? (held.current?.id === item.id ? held.current : undefined) : item
    const click = (e: MouseEvent) => {
      if (selectsMeeting(selected.length, command(e), e.shiftKey)) {
        e.preventDefault(); e.stopPropagation(); select({ type: e.shiftKey ? 'range' : 'toggle', id: item.id, visible })
      }
    }
    // A thumb drag can outrun the card read. Show the actual meeting immediately.
    // Leave the same button under a press or keyboard focus until the interaction ends.
    if (!meeting || activePreview === item.id) return <li className="native-meeting-row" key={item.id} style={style} data-row-id={item.id} data-selected={selected.includes(item.id)} onClickCapture={click}>
      <div className="native-meeting-card">
        <button className="native-meeting-link" onClick={() => onOpen(item.id)} data-meeting-id={item.id}
          onPointerDown={() => setActivePreview(item.id)} onPointerCancel={() => setActivePreview(undefined)}
          onFocus={() => setActivePreview(item.id)} onBlur={() => setActivePreview(undefined)}>
          <span className="meeting-content">
            <span className="meeting-identity"><time>{timeOf(item.startedAt)}</time></span>
            <span className="meeting-description"><strong>{item.title}</strong></span>
          </span>
          {slot?.summary && <span className="meeting-excerpt">{slot.summary}</span>}
        </button>
      </div>
    </li>
    if (loading) return <li className="native-meeting-row" key={meeting.id}><PastCard c={meeting} onOpen={onOpen} me="" showFolders={showFolders} loading /></li>
    return <MeetingRow key={meeting.id} id={meeting.id} style={style} recording={meeting.state === 'recording'} paused={!!meeting.paused} selected={selected.includes(meeting.id)} targets={meetingTargets(selected, meeting.id)} memberships={memberships} busy={busy}
      onSelect={() => select({ type: 'select', id: meeting.id, visible })} onTrash={ids => void trash(ids)}
      onClick={click}>
      {openFolders => <PastCard c={meeting} onOpen={onOpen} openFolder={openFolder} openFolders={openFolders} me={me} selected={selected.includes(meeting.id)} dragIds={meetingTargets(selected, meeting.id)} showFolders={showFolders} />}
    </MeetingRow>
  }
  return <section ref={list} className={history && 'meeting-history'} style={history && { height: history.layout.height }}
    onFocusCapture={e => hold(e.target)} onContextMenuCapture={e => hold(e.target)}
    onDragStartCapture={e => { dragging.current = true; hold(e.target) }} onDragEndCapture={() => { dragging.current = false }}
    aria-label={t('Saved meetings')} data-selecting={selected.length > 0} onKeyDown={e => {
    if (!list.current?.contains(e.target as Node) || (e.target as HTMLElement).closest('input,textarea,[contenteditable=true],[role="menu"]')) return
    if (command(e) && e.key.toLowerCase() === 'a' && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      select({ type: 'all', visible: history ? visible.slice(history.span.start, history.span.end) : visible })
    } else if (e.key === 'Escape') { e.preventDefault(); select({ type: 'clear' }) }
  }}>
    {days.map(({ key, label, date, first, cards }) => <div className="native-meeting-day" key={key} style={first && { top: first.heading }}>
      <h2 data-row-heading={loading ? undefined : key} data-testid={loading ? undefined : "past-day"}>{loading ? <span className="loading-bar" style={{ width: 48 }} /> : <>{label}{date && <span>{date}</span>}</>}</h2>
      <ul style={first && { paddingTop: first.top - first.heading - DAY_HEADING }}>{cards.map(row)}</ul>
    </div>)}
    {more && <div data-testid="past-more" ref={sentinel} className="h-8" aria-hidden="true" />}
    {!loading && selected.length > 0 && <MeetingSelectionBar ids={selected} memberships={memberships} list={list} busy={busy} clear={() => select({ type: 'clear' })} trash={() => void trash(selected)} />}
  </section>
})

// Keep people and previews on whole words. Titles use native ellipsis so a
// long word cannot leave a hole before the attendee separator. Leave unbroken text
// (such as a URL or a Japanese sentence) to the browser's native truncation.
const RowText = memo(function RowText({ text }: { text: string }) {
  if (!/\s/.test(text)) return text
  return <bdi>{text.split(/(\s+)/).map((part, index) =>
    index % 2 === 1 || part.length > 24 ? part : <span key={index}>{part}</span>)}</bdi>
})

/** when: a trailing label in place of time; fixed: not dragged onto folders */
export function PastCard({ c, onOpen, openFolder, openFolders, when, fixed, me, selected, dragIds, showFolders = true, showDate = false, loading = false }: { selected?: boolean; dragIds?: string[]; loading?: boolean; c: MeetingCard; onOpen: (id: string) => void; openFolder?: (id: string) => void; openFolders?: (suggestedId: string) => void; when?: string; fixed?: boolean; me: string; showFolders?: boolean; showDate?: boolean }) {
  const recording = c.state === 'recording'
  const status = loading ? undefined : meetingStatus(c)
  const people = loading ? '' : meetingRowPeople(c.attendees, me)
  const preview = c.gist ?? c.preview
  const folders = useOrderedFolders(c.folders ?? [])
  const filed = <FolderSlots folders={folders} loading={loading}>{(folder, inPanel) =>
    <FolderPill key={folder.id} folder={folder} loading={loading} data-testid={loading || inPanel ? undefined : "past-note-folder"} data-opens={!!openFolder && !loading}
      onFocus={e => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
      onClick={e => { e.stopPropagation(); if (openFolder) openFolder(folder.id); else onOpen(c.id) }} />
  }</FolderSlots>
  // dragged onto a folder in the sidebar, it goes into that folder
  return <div data-testid={loading ? undefined : "past-note"} className="native-meeting-card" draggable={!fixed && !loading} onDragStart={fixed ? undefined : (e) => {
    if ((e.target as HTMLElement).closest('.meeting-folders')) { e.preventDefault(); return }
    e.dataTransfer.setData(MEETING_DRAG, dragIds && dragIds.length > 1 ? JSON.stringify(dragIds) : c.id)
    e.dataTransfer.effectAllowed = 'link'
    const preview = document.createElement('div')
    preview.className = 'meeting-drag-preview'
    preview.setAttribute('aria-hidden', 'true')
    preview.append(e.currentTarget.querySelector('.meeting-identity')!.cloneNode(true), e.currentTarget.querySelector('.meeting-description strong')!.cloneNode(true))
    if (dragIds && dragIds.length > 1) { const count = document.createElement('span'); count.className = 'meeting-drag-count'; count.textContent = t('{count} meetings', { count: dragIds.length }); preview.append(count) }
    document.body.append(preview)
    e.dataTransfer.setDragImage(preview, 24, 24)
    // The native drag keeps its snapshot after this frame; no duplicate row stays in the page.
    requestAnimationFrame(() => preview.remove())
  }}>
    <button data-meeting-id={c.id} aria-keyshortcuts={fixed || loading ? undefined : 'Shift+F10'} disabled={loading} onClick={() => onOpen(c.id)} aria-pressed={selected} className="native-meeting-link">
      <span className="meeting-content">
        <span className="meeting-identity">
          {selected && <Check size={16} data-testid="meeting-selected" aria-hidden="true" />}
          {loading ? <span className="loading-bar" style={{ width: 45 }} />
            : when ? !selected && <FileText size={16} aria-hidden="true" />
            : showDate ? <time dateTime={new Date(meetingListTime(c)).toISOString()} title={timeOf(meetingListTime(c))}>{dayLabel(meetingListTime(c))}</time>
            : <time>{timeOf(meetingListTime(c))}</time>}
        </span>
        <span className="meeting-description">
          <strong>{loading ? <span className="loading-bar" style={{ width: c.title.length * 6, maxWidth: '85%' }} /> : c.title}</strong>
          {(loading || people) && <span data-testid={loading ? undefined : "past-note-attendees"} title={c.attendees.map(p => p.name).join(', ') || undefined}>
            <span className="block truncate">{loading ? <span className="loading-bar" style={{ width: 110 }} /> : <RowText text={people} />}</span>
          </span>}
        </span>
      </span>
      {!loading && (when || status) && <span className="meeting-meta row-swap-meta">
        {when ? <span className="whitespace-nowrap">{when}</span> : recording ? <span className="meeting-live-label">
          <span className="meeting-live" data-kind="recording" aria-hidden={!!c.paused}><Circle size={6} fill="currentColor" />{t('Recording')}</span>
          <span className="meeting-live" data-kind="paused" aria-hidden={!c.paused}><Pause size={10} fill="currentColor" strokeWidth={0} />{t('Paused')}</span>
        </span> : status && <span className="meeting-live" data-kind={status.kind} title={status.reason}>
          {status.kind === 'working' && (status.active ? <Loader size={12} /> : <Circle size={6} fill="currentColor" />)}
          {status.label}
        </span>}
      </span>}
      {!loading && !fixed && !status && preview && <span className="meeting-excerpt" data-testid="past-note-preview"><RowText text={preview} /></span>}
    </button>
    {showFolders && <div className="meeting-folders" data-testid={loading ? undefined : "past-note-folders"}>
      {fixed || loading ? filed : <FolderChip meetingId={c.id} row rowFolders={c.folders ?? []} onChoose={openFolders ?? (() => onOpen(c.id))}>{filed}</FolderChip>}
    </div>}
  </div>
}

/** The real row and date-group layout, with representative line lengths rather than viewport-wide bars. */
export function MeetingListLoading({ grouped = true, showFolders = true }: { grouped?: boolean; showFolders?: boolean }) {
  const cards: MeetingCard[] = Array.from({ length: 5 }, (_, n) => ({
    id: `loading-${n}`, title: ['Weekly planning', 'Design and audio review', 'Team standup'][n % 3],
    state: 'done', preview: '', eventId: null, app: null, language: null, titleSource: 'user', startedAt: new Date(2026, 0, n < 3 ? 2 : 1).getTime(), endedAt: 1, durationMs: 120000,
    attendees: [], folders: n % 2 ? [{ id: 'loading-folder', name: '', color: 'violet', icon: 'folder', count: 0 }] : [],
  }))
  return grouped ? <PastNotes cards={cards} day="" more={false} sentinel={() => {}} onOpen={() => {}} showFolders={showFolders} loading />
    : <ul>{cards.map(c => <li className="native-meeting-row trash-row" key={c.id}><PastCard c={c} onOpen={() => {}} me="" showFolders={showFolders} loading /></li>)}</ul>
}

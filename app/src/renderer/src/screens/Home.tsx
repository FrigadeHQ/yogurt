import { InlineError, ReadError } from '../components/InlineError'
import { meetingStatus } from '../../../shared/meetingStatus'
import { LoadingContent } from '../components/LoadingContent'
import { StartRecording } from '../components/StartRecording'
import { Search, Check, Circle, FileText } from '../components/Icons'
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import type { MeetingCard } from '../../../shared/types'
import { useScrollMemory } from '../useScrollMemory'
import { loadUpTo, meetingCursor } from '../paging'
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

const PAGE = 40
const loadedCounts = new Map<string, number>()

/** The saved meetings list; the workspace owns the calendar beside it. */
export function Home({ open, openSearch, openFolder, agendaJump, searching, onCalendarGone }: { open: (id: string) => void; openSearch: () => void; openFolder?: (id: string) => void; agendaJump?: { at: number }; searching?: boolean; onCalendarGone?: () => void }) {
  const past = usePastNotes()
  const day = useDay()
  const [emptyActions, setEmptyActions] = useState<HTMLDivElement | null>(null)
  const [listReady, setListReady] = useState(false)
  useMeetingDateJump(agendaJump, past, listReady && !searching)
  return <div data-testid="home" className="native-home">
    <StartRecording testId="new-note" emptyActions={emptyActions} onGone={onCalendarGone} />
    <div className="native-library" ref={past.setRoot} tabIndex={-1}>
      <div className="library-page-heading justify-between">
        <h1>{t('Meetings')}</h1>
        <button className="workspace-search home-search" aria-label={t('Search meetings')} onClick={openSearch} aria-haspopup="dialog" aria-keyshortcuts={onMac() ? 'Meta+K' : 'Control+K'} title={`${t('Search meetings')} (${keys('⌘K')})`}>
          <Search size={16} aria-hidden="true" /><span>{t('Search')}</span><kbd aria-hidden="true">{keys('⌘K')}</kbd>
        </button>
      </div>
      {past.failed && !!past.cards?.length && <InlineError testId="meetings-read-error" retry={past.retry} />}
      <LoadingContent pending={!past.cards && !past.failed} onReady={() => setListReady(true)}
        testId="meetings-loading" skeleton={<MeetingListLoading />} className="library-load">
        {past.cards?.length ? <PastNotes cards={past.cards} day={day} more={past.more} sentinel={past.setSentinel}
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

/**
 * Past notes a page at a time: the next page loads as the end of the list comes near. Any change to a meeting
 * reloads what is already shown (one query, however far down the person scrolled). folder: only its meetings (a
 * folder's page), which also follow every change to folders.
 */
export function usePastNotes(folder?: string, enabled = true) {
  const [cards, setCards] = useState<MeetingCard[]>()
  const [more, setMore] = useState(false)
  const [failed, setFailed] = useState<'list' | 'page'>()
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)
  const memoryKey = folder ? `folder/${folder}` : 'meetings'
  const scroll = useScrollMemory<HTMLDivElement>(memoryKey, !!cards)
  const animateRows = useMeetingRowMotion(scroll, memoryKey)
  const attachRoot = useCallback((el: HTMLDivElement | null) => { scroll.current = el; setRoot(el) }, [scroll])
  const shown = useRef(loadedCounts.get(memoryKey) ?? 0)
  const loading = useRef(false)
  const seq = useRef(0)

  const reload = useCallback(() => {
    const mine = ++seq.current
    loading.current = true
    // however far down the person scrolled, in steps (one call to main is capped)
    void readMeetingRows(() => loadUpTo((o) => window.yogurt.meetings.cards({ ...o, ...(folder ? { folder } : {}) }), shown.current, PAGE)).then(({ cards: list, more }) => {
      if (mine !== seq.current) return
      loading.current = false
      setFailed(undefined)
      animateRows(list)
      shown.current = list.length; loadedCounts.set(memoryKey, list.length); setCards(list); setMore(more)
    }).catch(() => { if (mine === seq.current) { loading.current = false; setFailed('list') } })
  }, [folder, animateRows])
  useEffect(() => {
    if (!enabled) return
    reload()
    // notes being written change meetings often: one reload for a burst, and the list still follows a long one
    const changes = burst(reload, 150, 600)
    const off = window.yogurt.meetings.onChange(changes.changed)
    const offFolders = window.yogurt.folders.onChange(changes.changed)
    const offPause = onMeetingPause((id, paused) => setCards(current => current?.map(card =>
      card.id === id && card.state === 'recording' ? { ...card, paused: paused || undefined } : card)))
    return () => { off(); offFolders(); offPause(); changes.stop(); seq.current++ }
  }, [reload, folder, enabled])

  const next = useCallback(() => {
    if (loading.current || !cards?.length) return
    loading.current = true
    const last = cards[cards.length - 1]
    const mine = seq.current
    void window.yogurt.meetings.cards({ limit: PAGE, before: meetingCursor(last), ...(folder ? { folder } : {}) }).then((page) => {
      if (mine !== seq.current) return
      loading.current = false
      setFailed(undefined)
      setCards((cur) => {
        const have = new Set(cur?.map((c) => c.id))
        const all = [...(cur ?? []), ...page.filter((c) => !have.has(c.id))]
        shown.current = all.length; loadedCounts.set(memoryKey, all.length)
        return all
      })
      setMore(page.length === PAGE)
    }).catch(() => { if (mine === seq.current) { loading.current = false; setFailed('page') } })
  }, [cards, folder])

  useEffect(() => {
    if (!sentinel || !root || !more) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) next() }, { root, rootMargin: '800px 0px' })
    io.observe(sentinel)
    return () => io.disconnect()
  }, [sentinel, root, more, next])

  return { cards, root, more, next, failed, retry: failed === 'page' ? next : reload, setRoot: attachRoot, setSentinel }
}

/** Delete on a row moves the meeting to the Trash at once (Undo in the note at the bottom) */
export function PastNotes({ cards, day, more, sentinel, onOpen, openFolder, showFolders = true, loading = false }: { loading?: boolean; cards: MeetingCard[]; day: string; more: boolean; sentinel: (el: HTMLDivElement | null) => void; onOpen: (id: string) => void; openFolder?: (id: string) => void; showFolders?: boolean }) {
  const lang = useLanguage()
  const me = useMyName()
  const [selection, select] = useReducer(meetingSelection, emptySelection)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false), list = useRef<HTMLElement>(null)
  const visible = useMemo(() => cards.map(card => card.id), [cards])
  const memberships = useMemo(() => Object.fromEntries(cards.map(card => [card.id, (card.folders ?? []).map(folder => folder.id)])), [cards])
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
    const out: Array<{ key: string; label: string; date?: string; cards: MeetingCard[] }> = []
    for (const c of cards) {
      const at = meetingListTime(c)
      const key = new Date(at).toDateString()
      if (out.at(-1)?.key === key) out.at(-1)!.cards.push(c)
      else {
        const age = daysAgo(at)
        const date = age >= -1 && age < 7 ? new Date(at).toLocaleDateString(language(), { month: 'short', day: 'numeric' }) : undefined
        out.push({ key, label: dayLabel(at, { weekday: true }), date, cards: [c] })
      }
    }
    return out
  }, [cards, day, lang])
  return <section ref={list} aria-label={t('Saved meetings')} data-selecting={selected.length > 0} onKeyDown={e => {
    if (!list.current?.contains(e.target as Node) || (e.target as HTMLElement).closest('input,textarea,[contenteditable=true],[role="menu"]')) return
    if (command(e) && e.key.toLowerCase() === 'a' && !e.altKey && !e.shiftKey) { e.preventDefault(); select({ type: 'all', visible }) }
    else if (e.key === 'Escape') { e.preventDefault(); select({ type: 'clear' }) }
  }}>
    {days.map((group) => <div className="native-meeting-day" key={group.key}>
      <h2 data-row-heading={loading ? undefined : group.key} data-testid={loading ? undefined : "past-day"}>{loading ? <span className="loading-bar" style={{ width: 48 }} /> : <>{group.label}{group.date && <span>{group.date}</span>}</>}</h2>
      <ul>{group.cards.map((meeting) => loading ? <li className="native-meeting-row" key={meeting.id}><PastCard c={meeting} onOpen={onOpen} me="" showFolders={showFolders} loading /></li> : <MeetingRow key={meeting.id} id={meeting.id} recording={meeting.state === 'recording'} paused={!!meeting.paused} selected={selected.includes(meeting.id)} targets={meetingTargets(selected, meeting.id)} memberships={memberships} busy={busy}
        onSelect={() => select({ type: 'select', id: meeting.id, visible })} onTrash={ids => void trash(ids)}
        onClick={e => {
          if (selectsMeeting(selected.length, command(e), e.shiftKey)) {
            e.preventDefault(); e.stopPropagation(); select({ type: e.shiftKey ? 'range' : 'toggle', id: meeting.id, visible })
          }
        }}>
        {openFolders => <PastCard c={meeting} onOpen={onOpen} openFolder={openFolder} openFolders={openFolders} me={me} selected={selected.includes(meeting.id)} dragIds={meetingTargets(selected, meeting.id)} showFolders={showFolders} />}
      </MeetingRow>)}</ul>
    </div>)}
    {more && <div data-testid="past-more" ref={sentinel} className="h-8" aria-hidden="true" />}
    {!loading && selected.length > 0 && <MeetingSelectionBar ids={selected} memberships={memberships} list={list} busy={busy} clear={() => select({ type: 'clear' })} trash={() => void trash(selected)} />}
  </section>
}

// Keep people and previews on whole words. Titles use native ellipsis so a
// long word cannot leave a hole before the attendee separator. Leave unbroken text
// (such as a URL or a Japanese sentence) to the browser's native truncation.
const RowText = memo(function RowText({ text }: { text: string }) {
  if (!/\s/.test(text)) return text
  return <bdi>{text.split(/(\s+)/).map((part, index) =>
    index % 2 === 1 || part.length > 24 ? part : <span key={index}>{part}</span>)}</bdi>
})

/** when: a trailing label in place of time; fixed: not dragged onto folders */
export function PastCard({ c, onOpen, openFolder, openFolders, when, fixed, me, selected, dragIds, showFolders = true, loading = false }: { selected?: boolean; dragIds?: string[]; loading?: boolean; c: MeetingCard; onOpen: (id: string) => void; openFolder?: (id: string) => void; openFolders?: (suggestedId: string) => void; when?: string; fixed?: boolean; me: string; showFolders?: boolean }) {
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
          <span className="meeting-live" aria-hidden={!!c.paused}><Circle size={6} fill="currentColor" aria-hidden="true" />{t('Recording')}</span>
          <span className="meeting-live" aria-hidden={!c.paused}><Circle size={6} fill="currentColor" aria-hidden="true" />{t('Paused')}</span>
        </span> : status && <span className="meeting-live" data-kind={status.kind}>
          {status.kind === 'working' && !status.active && <Circle size={6} fill="currentColor" aria-hidden="true" />}
          <span className={status.active ? 'chat-step' : undefined}>{status.label}</span>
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

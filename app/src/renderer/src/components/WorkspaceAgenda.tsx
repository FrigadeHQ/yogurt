import { ActionTooltip } from './ActionTooltip'
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { MeetingView } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { readAgendaOpen, saveAgendaOpen } from '../agenda'
import { RecorderContext } from '../recorder'
import { burst } from '../burst'
import { keys, onMac } from '../keys'
import { Agenda } from './Agenda'
import { SidebarToggle } from './Icons'
import { toasts } from './TrashToast'

/** Notes start with room to read. Opening the calendar in a note leaves the library preference alone. */
export function WorkspaceAgenda({ open, prepareMotion, agendaJump, makeRoomForAgenda, revision = 0, offered = true, reading = false, children }: {
  prepareMotion?: (animate: boolean) => void
  open: (id: string) => void; agendaJump?: { at: number }; makeRoomForAgenda?: () => () => void; revision?: number; offered?: boolean; reading?: boolean; children: ReactNode
}) {
  const recorder = useContext(RecorderContext)
  const view = recorder?.recording && recorder.view?.kind === 'recording' ? recorder.view : undefined
  const recordingId = view?.meetingId
  const [activeNote, setActiveNote] = useState<MeetingView>()
  useEffect(() => {
    if (!recordingId) { setActiveNote(undefined); return }
    let active = true
    const load = () => { void window.yogurt.meetings.get(recordingId).then(note => { if (active) setActiveNote(note) }).catch(() => { if (active) setActiveNote(undefined) }) }
    load()
    const changes = burst(load, 150, 600), off = window.yogurt.meetings.onChange(changes.changed)
    return () => { active = false; off(); changes.stop() }
  }, [recordingId])
  const recording = activeNote && activeNote.id === recordingId ? { ...activeNote, paused: view?.paused } : undefined
  const [calendarRevision, setCalendarRevision] = useState(0)
  const start = async (eventId: string | null) => {
    toasts.close('home-message')
    const r = await window.yogurt.meetings.start(eventId).catch(() => ({ error: 'failed' as const }))
    if (!('error' in r)) return
    if (r.error === 'gone') setCalendarRevision((revision) => revision + 1)
    toasts.add({ type: r.error === 'gone' ? 'warning' : 'error', id: 'home-message', data: { testId: 'home-message' }, title: r.error === 'gone' ? t('That meeting is no longer on your calendar.') : t("Yogurt couldn't start the notes. Try again in a moment.") })
  }
  const calendar = offered && window.yogurt.capabilities.calendar
  const [libraryOpen, setLibraryOpen] = useState(() => readAgendaOpen())
  const [noteOpen, setNoteOpen] = useState(() => readAgendaOpen(true))
  const agendaOpen = reading ? noteOpen : libraryOpen
  const setAgendaOpen = reading ? setNoteOpen : setLibraryOpen
  const wasReading = useRef(reading)
  const [agendaMotion, setAgendaMotion] = useState(false)
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const restoreSidebar = useRef<(() => void) | undefined>(undefined)
  const releaseSidebar = () => { restoreSidebar.current?.(); restoreSidebar.current = undefined }
  const hasAgendaRoom = () => {
    const workspace = panel.current?.closest<HTMLElement>('.workspace-content')
    const toolbar = workspace?.querySelector<HTMLElement>('.workspace-toolbar')
    if (!workspace || !toolbar) return true
    const style = getComputedStyle(toolbar)
    const start = parseFloat(style.paddingInlineStart)
    const end = style.direction === 'rtl' ? parseFloat(style.paddingInlineEnd) : 16
    const caption = parseFloat(style.right) || 0
    const download = toolbar.querySelector('.notes-download-status')
    const status = download ? parseFloat(getComputedStyle(download).minWidth) + parseFloat(style.columnGap) : 0
    // Reserve the compact recorder even while idle, plus the native chrome and RTL clearance.
    return workspace.clientWidth >= 270 + 240 + start + end + caption + status
  }
  const revealAgenda = () => {
    if (!hasAgendaRoom() && !restoreSidebar.current && panel.current?.closest('.workspace:not(.sidebar-collapsed)')) {
      restoreSidebar.current = makeRoomForAgenda?.()
    }
    setAgendaOpen(true)
  }
  useLayoutEffect(() => () => releaseSidebar(), [])
  useLayoutEffect(() => { setToolbar(document.getElementById('workspace-agenda-actions')) }, [])
  useLayoutEffect(() => {
    const changedPage = wasReading.current !== reading
    wasReading.current = reading
    if (changedPage) {
      setAgendaMotion(false)
      if (!agendaOpen) releaseSidebar()
    }
    // Settings borrows the full width without closing Agenda or replaying its toggle motion.
    if (!calendar) { setAgendaMotion(false); return }
    const workspace = panel.current?.closest<HTMLElement>('.workspace-content')
    if (!workspace || !agendaOpen) return
    const resize = () => {
      if (hasAgendaRoom()) return
      if (panel.current?.contains(document.activeElement)) toggle.current?.focus({ preventScroll: true })
      prepareMotion?.(false)
      setAgendaMotion(false); setAgendaOpen(false); releaseSidebar()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(workspace)
    const toolbar = workspace.querySelector('.workspace-toolbar')
    if (toolbar) observer.observe(toolbar)
    const children = new MutationObserver(resize)
    if (toolbar) children.observe(toolbar, { childList: true })
    // A route change can restore a calendar the user opened at a narrow width.
    // Let the sidebar yield before the observer measures the new page.
    if (changedPage) revealAgenda()
    else resize()
    return () => { observer.disconnect(); children.disconnect() }
  }, [calendar, agendaOpen, reading])
  useLayoutEffect(() => {
    // An explicit Go to date opens this visit without changing the saved preference.
    if (agendaJump) { setAgendaMotion(false); revealAgenda() }
  }, [agendaJump])
  useEffect(() => {
    if (!agendaMotion) return
    // Keep an inert exit mounted until the slide actually settles.
    let active = true
    const waitForSlide = () => {
      if (!active) return
      const slide = panel.current?.getAnimations().find(a => a.id === 'workspace-slide' && a.playState === 'running')
      if (slide) void slide.finished.then(waitForSlide, waitForSlide)
      else setAgendaMotion(false)
    }
    waitForSlide()
    return () => { active = false }
  }, [agendaOpen, agendaMotion])
  const toggleAgenda = (pointer: boolean) => {
    if (panel.current?.contains(document.activeElement)) toggle.current?.focus({ preventScroll: true })
    const animate = pointer && !restoreSidebar.current && hasAgendaRoom() && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    prepareMotion?.(animate)
    setAgendaMotion(animate)
    if (agendaOpen) { setAgendaOpen(false); releaseSidebar() }
    else revealAgenda()
    saveAgendaOpen(!agendaOpen, reading)
  }
  const label = agendaOpen ? t('Hide Agenda') : t('Show Agenda')
  return <div className="workspace-agenda" data-agenda-open={calendar && agendaOpen} data-agenda-motion={calendar && agendaMotion}>
    {calendar && toolbar && createPortal(<ActionTooltip shortcut={keys('⌃⌘A')}><button ref={toggle} id="home-agenda-toggle" className="ghost-btn workspace-icon agenda-toggle no-drag"
      aria-label={label} aria-expanded={agendaOpen} aria-controls="home-agenda" aria-keyshortcuts={onMac() ? 'Control+Meta+A' : 'Control+Shift+A'} data-agenda-motion={agendaMotion} onClick={e => toggleAgenda(e.detail > 0)}>
      <SidebarToggle className="flex-none -scale-x-100 rtl:scale-x-100" size={16} aria-hidden="true" />
    </button></ActionTooltip>, toolbar)}
    <div className="workspace-page">{children}</div>
    {calendar && <div ref={panel} id="home-agenda" className="home-agenda-panel" inert={!agendaOpen}>
      {(agendaOpen || agendaMotion) && <Agenda revision={calendarRevision + revision} recording={recording} onStart={start} onOpen={open} jumpTo={agendaJump} />}
    </div>}
  </div>
}


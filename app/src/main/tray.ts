import { app, Menu, nativeImage, nativeTheme, powerMonitor, systemPreferences, Tray, type MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { activeMeeting, onMeetingChange } from './meeting'
import { execFile } from 'node:child_process'
import { formatTrayTime, hasTrayHost, nextTrayEvent, trayItems, trayLook, trayWindowEnd, type TrayItem } from './trayMenu'
import { localeTag } from '../shared/dates'
import { onLanguage } from '../shared/i18n'
import { onRecordingEvent, recordingPaused } from './capture'
import { matchesEvent, type CalEvent, type CalendarSource } from './calendar'
import { quitByUser } from './quitByUser'

function systemTrayTime(start: number, dated: boolean): string {
  let hour12: boolean | undefined
  if (process.platform === 'darwin') {
    if (systemPreferences.getUserDefault('AppleICUForce24HourTime', 'boolean')) hour12 = false
    else if (systemPreferences.getUserDefault('AppleICUForce12HourTime', 'boolean')) hour12 = true
  }
  return formatTrayTime(start, dated, localeTag(app.getSystemLocale()), hour12)
}

function iconPath(name = 'tray'): string {
  const candidates = [
    process.resourcesPath && join(process.resourcesPath, `${name}.png`),
    join(__dirname, `../../resources/${name}.png`),
  ].filter((x): x is string => !!x)
  return candidates.find((c) => existsSync(c)) ?? candidates.at(-1)!
}

/** Linux: is there a tray (a StatusNotifier host) to show the icon in? GNOME has one only with its AppIndicator extension. */
export const linuxTrayHost = (): Promise<boolean> => new Promise((done) => {
  execFile('dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', 'string:org.kde.StatusNotifierWatcher'],
    { timeout: 3000 }, (error, stdout) => done(!error && hasTrayHost(stdout)))
})

/**
 * Yogurt in the menu bar (the notification area on Windows, the tray on Linux): it keeps running there with its window closed, so it still notices calls.
 * The menu says what is recording. Tests run without it on screen (show: false) and read the menu through items().
 */
export function createTray(d: { show: boolean; visible?: boolean; showNextMeeting?: boolean; recordingIndicatorVisible?(): boolean
  open(): void; newNote(): void; stop(id: string): void
  pause(id: string, paused: boolean): void; ask(): void; settings(): void
  events(): Promise<CalEvent[]>; event(event: CalEvent, join: boolean): void | Promise<void>
  joinOnly(event: CalEvent): void | Promise<void>; copyLink(url: string): void; openCalendar(event: CalEvent): void | Promise<void>
  calendars(): Promise<CalendarSource[]>
  elapsed(): number; now?: () => number
  /** the computer: a Mac's template icon and calendar title, a colour icon elsewhere */
  os?: string
  /** Linux: whether a tray host is there to show the icon */
  host?: () => Promise<boolean>
  namesHidden?(): boolean
}) {
  const os = d.os ?? 'darwin'
  let visible = d.visible !== false, hosted = true, iconName = ''
  /** hide when sharing, during a call: the icon is out of the menu bar until it ends */
  let away = false
  let showNextMeeting = d.showNextMeeting !== false
  let lastTitle: string | undefined, lastTooltip: string | undefined
  let clock: NodeJS.Timeout | undefined
  let tray: Tray | undefined
  let items: TrayItem[] = []
  let events: CalEvent[] = []
  let fallingBehindId: string | undefined
  const now = d.now ?? Date.now
  const eventAction = async (eventId: string, action: TrayItem['id']) => {
    const candidates = (await d.events()).filter(e => matchesEvent(e, eventId))
    const event = candidates.find(e => !e.declined)
    if (!event || !showNextMeeting) return
    if (action === 'open-calendar') return d.openCalendar(event)
    if (action === 'copy-link') { if (event.url?.trim()) d.copyLink(event.url.trim()); return }
    if (action === 'join-only') { if (event.url?.trim()) return d.joinOnly(event); return }
    if (activeMeeting() || event.allDay || event.end <= now() || event.start >= trayWindowEnd(now()) || (action === 'join' && !event.url?.trim())) return
    return d.event(event, action === 'join')
  }
  const act = (id: TrayItem['id'], eventId?: string) => {
    const m = activeMeeting()
    if (id === 'open') d.open()
    else if (id === 'new' && !m) d.newNote()
    else if (id === 'ask') d.ask()
    else if (id === 'settings') d.settings()
    else if (['record', 'join', 'join-only', 'copy-link', 'open-calendar'].includes(id) && eventId && showNextMeeting) {
      void eventAction(eventId, id).catch(error => console.error('Menu bar event action failed', error))
    }
    else if (id === 'pause' && m) d.pause(m.id, !recordingPaused(m.id))
    else if (id === 'stop' && m) d.stop(m.id)
    else if (id === 'quit') quitByUser()
  }
  const look = (m: ReturnType<typeof activeMeeting>, next?: CalEvent, at = now()) =>
    trayLook(os, m ? { paused: recordingPaused(m.id), eventId: m.eventId } : null, m ? d.elapsed() : 0, next, at, systemTrayTime, !d.namesHidden?.())
  const themedIcon = (name: string) => os !== 'darwin' && nativeTheme.shouldUseDarkColors ? name + '-dark' : name
  const image = (name: string) => {
    if (name.startsWith('#')) {
      const rgb = parseInt(name.slice(1), 16), pixels = Buffer.alloc(12 * 32 * 4)
      // Native bitmaps use BGRA on the supported little-endian desktop platforms.
      const pixel = Buffer.from([rgb & 255, (rgb >> 8) & 255, (rgb >> 16) & 255, 255])
      for (let y = 2; y < 30; y++) for (let x = 2; x < 8; x++) pixel.copy(pixels, (y * 12 + x) * 4)
      return nativeImage.createFromBitmap(pixels, { width: 12, height: 32, scaleFactor: 2 })
    }
    const icon = nativeImage.createFromPath(iconPath(name))
    if (os === 'darwin') icon.setTemplateImage(true)
    return icon
  }
  const updateLook = () => {
    if (!tray) return
    const m = activeMeeting(), at = now()
    const next = showNextMeeting ? nextTrayEvent(events, at, m) : undefined
    const l = look(m, next, at)
    const name = themedIcon(l.icon)
    if (name !== iconName) { tray.setImage(image(name)); iconName = name }
    if (l.title !== null && l.title !== lastTitle) { tray.setTitle(l.title, { fontType: 'monospacedDigit' }); lastTitle = l.title }
    if (l.tooltip !== lastTooltip) { tray.setToolTip(l.tooltip); lastTooltip = l.tooltip }
  }
  const template = (list: TrayItem[]): MenuItemConstructorOptions[] => list.map(i => i.id === 'sep' ? { type: 'separator' }
    : { label: i.label, toolTip: i.toolTip, enabled: i.enabled, accelerator: i.accelerator,
      ...(i.color ? { icon: image(i.color) } : {}),
      ...(i.submenu ? { submenu: template(i.submenu) } : { click: () => act(i.id, i.eventId) }) })
  const refresh = () => {
    const m = activeMeeting()
    const paused = !!m && recordingPaused(m.id)
    if (tray && m && !paused) clock ??= setInterval(updateLook, 1000).unref()
    else { clearInterval(clock); clock = undefined }
    const at = now()
    if (m?.id !== fallingBehindId) fallingBehindId = undefined
    const fallingBehind = !!m && fallingBehindId === m.id && d.recordingIndicatorVisible?.() === false
    items = trayItems(m ? { id: m.id, eventId: m.eventId, title: m.title, elapsedMs: d.elapsed(), paused, fallingBehind } : null, showNextMeeting ? events : undefined, at, os, systemTrayTime)
    if (!tray) return
    tray.setContextMenu(Menu.buildFromTemplate(template(items)))
    updateLook()
  }
  const setVisible = (on: boolean) => {
    visible = on
    if (!on || !d.show || away) {
      tray?.destroy()
      tray = undefined
      lastTitle = lastTooltip = undefined
    } else if (!tray) {
      iconName = themedIcon(look(activeMeeting()).icon)
      tray = new Tray(image(iconName))
      tray.on('mouse-down', refresh)
      if (os !== 'darwin') tray.on('right-click', refresh)
      // Windows: a left click opens Yogurt and a right click shows the menu (Linux trays mostly show the menu)
      if (os !== 'darwin') tray.on('click', () => d.open())
    }
    refresh()
  }
  let calendarRevision = 0
  const refreshCalendar = async () => {
    const revision = ++calendarRevision
    try {
      const [result, sources] = await Promise.all([d.events(), d.calendars()])
      if (revision === calendarRevision) {
        events = result.map(event => event.calendar ? { ...event, calendar: { ...event.calendar,
          color: sources.find(source => source.id === event.calendar!.id)?.color ?? event.calendar.color } } : event)
        refresh()
      }
    } catch (error) {
      if (revision === calendarRevision) { events = []; refresh() }
      console.warn('Menu bar calendar unavailable', error)
    }
  }
  void d.host?.().then((yes) => {
    hosted = yes
    if (!yes) console.warn('TRAY no tray host here (GNOME needs the AppIndicator extension): closing the window minimises it')
  })
  let calendar: NodeJS.Timeout
  const tick = () => {
    clearTimeout(calendar)
    calendar = setTimeout(tick, 60_000 - now() % 60_000).unref()
    refresh()
  }
  const poll = setInterval(() => void refreshCalendar(), 5 * 60_000).unref()
  const resume = () => { void refreshCalendar(); tick() }
  void refreshCalendar()
  tick()
  setVisible(visible)
  powerMonitor.on('resume', resume)
  if (os !== 'darwin') nativeTheme.on('updated', updateLook)
  app.on('will-quit', () => {
    clearInterval(clock); clearInterval(poll); clearTimeout(calendar); powerMonitor.off('resume', resume)
    if (os !== 'darwin') nativeTheme.off('updated', updateLook)
  })
  onMeetingChange(refresh)
  onLanguage(refresh)
  onRecordingEvent((e) => {
    if (e.t === 'paused') refresh()
    if (e.t === 'warn' && e.code === 'falling-behind' && !fallingBehindId) {
      fallingBehindId = activeMeeting()?.id
      if (fallingBehindId && d.recordingIndicatorVisible?.() === false) refresh()
    }
  })
  return {
    setVisible, setShowNextMeeting: (on: boolean) => { showNextMeeting = on; refresh() },
    refresh, refreshCalendar, items: () => { refresh(); return items.map((i) => i.label) },
    click: (id: TrayItem['id']) => act(id, items.flatMap(i => [i, ...(i.submenu ?? [])]).find(i => i.id === id)?.eventId),
    /** hide when sharing, during a call: out of the menu bar, then back if it's on in Settings. Only a change moves it */
    stepAside: (on: boolean) => { if (away !== on) { away = on; setVisible(visible) } },
    /** whether the person can see the icon (on in Settings, not stepped aside, and a tray to show it in): closing hides the window only then */
    shown: () => visible && hosted && !away,
    /** for tests: each item's shortcut */
    accelerators: () => Object.fromEntries(items.filter((i) => i.accelerator).map((i) => [i.label, i.accelerator])),
  }
}

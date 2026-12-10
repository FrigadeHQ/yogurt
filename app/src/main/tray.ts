import { app, Menu, nativeImage, nativeTheme, powerMonitor, systemPreferences, Tray, type MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { activeMeeting, onMeetingChange } from './meeting'
import { execFile } from 'node:child_process'
import { formatTrayTime, hasTrayHost, nextTrayEvent, trayItems, trayLook, type TrayItem } from './trayMenu'
import { daysAgo, localeTag } from '../shared/dates'
import { onLanguage } from '../shared/i18n'
import { onRecordingEvent, recordingPaused } from './capture'
import { matchesEvent, type CalEvent } from './calendar'
import { quitByUser } from './quitByUser'
import type { hookMics } from './mics'
import type { MicsView } from '../shared/types'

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
  /** Yogurt's pill or notch is on screen now (widget.onScreen): a Mac's menu bar then leaves the timer to it */
  recordingIndicatorShown?(): boolean; open(): void; newNote(): void; stop(id: string): void
  pause(id: string, paused: boolean): void; ask(): void; settings(): void; openNote(id: string): void
  events(): Promise<CalEvent[]>; event(event: CalEvent, join: boolean): void | Promise<void>
  recent(): { id: string; title: string; startedAt: number }[]; elapsed(): number; now?: () => number
  mics: ReturnType<typeof hookMics>
  /** the computer: a Mac's template icon and timer title, a colour icon elsewhere */
  os?: string
  /** Linux: whether a tray host is there to show the icon */
  host?: () => Promise<boolean>
  namesHidden?(): boolean
}) {
  const os = d.os ?? 'darwin'
  let visible = d.visible !== false, hosted = true, iconName = ''
  let showNextMeeting = d.showNextMeeting !== false
  let lastTitle: string | undefined, lastTooltip: string | undefined
  let clock: NodeJS.Timeout | undefined
  let boundary: NodeJS.Timeout | undefined
  let tray: Tray | undefined
  let items: TrayItem[] = []
  let events: CalEvent[] = []
  let mics: MicsView | undefined, micRevision = 0
  let fallingBehindId: string | undefined
  const now = d.now ?? Date.now
  const recordEvent = async (eventId: string, join: boolean) => {
    const candidates = (await d.events()).filter(e => matchesEvent(e, eventId))
    const at = now(), event = nextTrayEvent(candidates, at)
    if (!event || !showNextMeeting || activeMeeting() || (join && !event.url?.trim())) return
    if (event.start <= at || daysAgo(event.start, at) === 0) return d.event(event, join)
  }
  const act = (id: TrayItem['id'], eventId?: string) => {
    const m = activeMeeting()
    if (id === 'open') d.open()
    else if (id === 'new' && !m) d.newNote()
    else if (id === 'ask') d.ask()
    else if (id === 'settings') d.settings()
    else if (id.startsWith('note:')) d.openNote(id.slice(5))
    else if (id.startsWith('mic:')) {
      try { if (!d.mics.setMic(id.slice(4) || null)) void refreshMics() }
      catch (error) { console.error('Menu bar microphone change failed', error); void refreshMics() }
    }
    else if ((id === 'record' || id === 'join') && eventId && !m && showNextMeeting) {
      void recordEvent(eventId, id === 'join').catch(error => console.error('Menu bar event action failed', error))
    }
    else if (id === 'pause' && m) d.pause(m.id, !recordingPaused(m.id))
    else if (id === 'stop' && m) d.stop(m.id)
    else if (id === 'quit') quitByUser()
  }
  const look = (m: ReturnType<typeof activeMeeting>, next?: CalEvent, at = now()) =>
    trayLook(os, m ? { paused: recordingPaused(m.id), indicatorShown: !!d.recordingIndicatorShown?.() } : null, m ? d.elapsed() : 0, next, at, systemTrayTime, !d.namesHidden?.())
  const themedIcon = (name: string) => os !== 'darwin' && nativeTheme.shouldUseDarkColors ? name + '-dark' : name
  const image = (name: string) => {
    const icon = nativeImage.createFromPath(iconPath(name))
    if (os === 'darwin') icon.setTemplateImage(true)
    return icon
  }
  const updateLook = () => {
    clearTimeout(boundary)
    if (!tray) return
    const m = activeMeeting(), at = now()
    const next = !m && showNextMeeting ? nextTrayEvent(events, at) : undefined
    if (next) {
      // Count down on the meeting's minute boundary, even for off-minute starts.
      const untilStart = next.start - at
      let untilChange = next.end - at
      if (untilStart > 3_600_000) untilChange = untilStart - 3_600_000
      else if (untilStart > 0) untilChange = untilStart % 60_000 || 60_000
      if (untilChange < 60_000 - at % 60_000) boundary = setTimeout(updateLook, untilChange).unref()
    }
    const l = look(m, next, at)
    const name = themedIcon(l.icon)
    if (name !== iconName) { tray.setImage(image(name)); iconName = name }
    if (l.title !== null && l.title !== lastTitle) { tray.setTitle(l.title, { fontType: 'monospacedDigit' }); lastTitle = l.title }
    if (l.tooltip !== lastTooltip) { tray.setToolTip(l.tooltip); lastTooltip = l.tooltip }
  }
  const template = (list: TrayItem[]): MenuItemConstructorOptions[] => list.map(i => i.id === 'sep' ? { type: 'separator' }
    : { label: i.label, sublabel: i.sublabel, enabled: i.enabled, accelerator: i.accelerator, ...(i.checked === undefined ? {} : { type: 'radio', checked: i.checked }),
      ...(i.submenu ? { submenu: template(i.submenu) } : { click: () => act(i.id, i.eventId) }) })
  const refresh = () => {
    const m = activeMeeting()
    const paused = !!m && recordingPaused(m.id)
    if (tray && m && !paused) clock ??= setInterval(updateLook, 1000).unref()
    else { clearInterval(clock); clock = undefined }
    const at = now()
    if (m?.id !== fallingBehindId) fallingBehindId = undefined
    const fallingBehind = !!m && fallingBehindId === m.id && d.recordingIndicatorVisible?.() === false
    items = trayItems(m ? { id: m.id, title: m.title, paused, fallingBehind } : null, showNextMeeting ? nextTrayEvent(events, at, m) : undefined, d.recent(), at, os, systemTrayTime, mics)
    if (!tray) return
    tray.setContextMenu(Menu.buildFromTemplate(template(items)))
    updateLook()
  }
  const refreshMics = async () => {
    const revision = ++micRevision
    try {
      const result = await d.mics.read()
      if (revision === micRevision) { mics = result; refresh() }
    } catch (error) { console.warn('Menu bar microphones unavailable', error) }
  }
  const refreshMenu = () => { refresh(); if (tray) void refreshMics() }
  const setVisible = (on: boolean) => {
    visible = on
    if (!on || !d.show) {
      clearTimeout(boundary)
      tray?.destroy()
      tray = undefined
      lastTitle = lastTooltip = undefined
    } else if (!tray) {
      iconName = themedIcon(look(activeMeeting()).icon)
      tray = new Tray(image(iconName))
      tray.on('mouse-down', refreshMenu)
      if (os !== 'darwin') tray.on('right-click', refreshMenu)
      // Windows: a left click opens Yogurt and a right click shows the menu (Linux trays mostly show the menu)
      if (os !== 'darwin') tray.on('click', () => d.open())
    }
    refreshMenu()
  }
  let calendarRevision = 0
  const refreshCalendar = async () => {
    const revision = ++calendarRevision
    try {
      const result = await d.events()
      if (revision === calendarRevision) { events = result; refresh() }
    } catch (error) {
      if (revision === calendarRevision) { events = []; refresh() }
      console.warn('Menu bar calendar unavailable', error)
    }
  }
  const offMics = d.mics.onChange(() => { if (tray) void refreshMics() })
  void d.host?.().then((yes) => {
    hosted = yes
    if (!yes) console.warn('TRAY no tray host here (GNOME needs the AppIndicator extension): closing the window minimises it')
  })
  let calendar: NodeJS.Timeout
  const tick = () => {
    clearTimeout(calendar)
    calendar = setTimeout(tick, 60_000 - now() % 60_000).unref()
    updateLook()
    if (tray) void refreshMics()
    void refreshCalendar()
  }
  tick()
  setVisible(visible)
  powerMonitor.on('resume', tick)
  if (os !== 'darwin') nativeTheme.on('updated', updateLook)
  app.on('will-quit', () => {
    clearInterval(clock); clearTimeout(calendar); clearTimeout(boundary); powerMonitor.off('resume', tick)
    offMics(); micRevision++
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
    refresh, refreshCalendar, refreshMics, items: () => { refresh(); return items.map((i) => i.label) },
    /** the pill or notch came on or went off screen: the title and icon only, so an open menu isn't rebuilt */
    indicatorChanged: updateLook,
    click: (id: TrayItem['id']) => act(id, items.find(i => i.id === id)?.eventId),
    /** whether the person can see the icon (on in Settings, and a tray to show it in): closing hides the window only then */
    shown: () => visible && hosted,
    /** for tests: each item's shortcut */
    accelerators: () => Object.fromEntries(items.filter((i) => i.accelerator).map((i) => [i.label, i.accelerator])),
  }
}

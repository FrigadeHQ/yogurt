import { isId } from './ipcArgs'

/**
 * yogurt://meeting/<id> opens that meeting in Yogurt from wherever a link can be clicked (a task, a note, an AI app's
 * answer). A link comes from outside the app, so it is honoured only in exactly this form, and all it ever does is
 * bring the window forward on a meeting, or on the meeting list when it names none.
 */
const START = 'yogurt://meeting/'

export const meetingLink = (id: string): string => START + id

/** the meeting a link names: null for anything but exactly yogurt://meeting/<id>, nothing before or after */
export function linkedMeeting(link: string): string | null {
  const id = link.startsWith(START) ? link.slice(START.length) : null
  return isId(id) ? id : null
}

/** where a link takes the window: the meeting's note, or the meeting list ('') when it names none there is */
export function linkRoute(link: string, exists: (id: string) => boolean): string {
  const id = linkedMeeting(link)
  return id && exists(id) ? `/note/${id}` : ''
}

/** the link Yogurt was started with: Windows and Linux hand it over as an argument (a Mac sends open-url) */
export const linkInArgs = (argv: string[]): string | undefined => argv.find((a) => /^yogurt:/i.test(a))

/**
 * Whether this copy tells the system to open yogurt:// links with it: the installed app on Windows, and the Linux
 * AppImage (its desktop file names the link, linuxDesktopEntry.ts). A Mac reads it from the app's Info.plist
 * (electron-builder.yml's protocols). Never while developing, testing or on a separate profile, which would take the
 * links from the installed Yogurt.
 */
export function registersLinks(o: { platform: string; packaged: boolean; fake: boolean; profile: boolean; appImage: boolean }): boolean {
  return o.packaged && !o.fake && !o.profile && (o.platform === 'win32' || (o.platform === 'linux' && o.appImage))
}

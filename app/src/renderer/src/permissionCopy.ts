import { AudioLines, Bell, CalendarDays, Mic, Users } from './components/Icons'
import type { PermissionKind } from '../../shared/types'
import { osWords } from './keys'
import { t } from '../../shared/i18n'

/**
 * What each permission gives the person: reason is the explanation Settings shows. pane and where
 * say where System Settings keeps it, for the guide.
 */
export const permissionCopy = (k: PermissionKind): { icon: typeof Mic; name: string; reason: string; pane: string; where: string } => {
  switch (k) {
    case 'mic': return {
      icon: Mic, name: t('Microphone'), reason: t('Yogurt transcribes your voice.'),
      pane: t('Microphone'), where: t('In Microphone, find Yogurt and turn it on.'),
    }
    case 'systemAudio': return {
      icon: AudioLines, name: t('Call audio'), reason: t('Yogurt transcribes the call audio without joining the call.'),
      pane: t('Screen & System Audio Recording'), where: t('In Screen & System Audio Recording, under System Audio Recording Only, turn on Yogurt.'),
    }
    case 'calendar': return {
      icon: CalendarDays, name: t('Calendar'), reason: t("You can use calendar events to add meeting titles and attendees to your notes."),
      pane: t('Calendars'), where: t('In Calendars, find Yogurt and turn it on.'),
    }
    case 'notifications': return {
      icon: Bell, name: t('Notifications'), reason: t('Meeting reminders show up as macOS notifications.'),
      pane: t('Notifications'), where: t('In Notifications, click Yogurt, then turn on Allow notifications.'),
    }
    case 'accessibility': return {
      icon: Users, name: t('Names from your calls'), reason: osWords({
        mac: t('With Accessibility access, Yogurt reads speaker names from supported call windows and adds them to the transcript.'),
        other: t('Yogurt reads speaker names from supported call windows and adds them to the transcript.'),
      }),
      pane: t('Accessibility'), where: t('In Accessibility, find Yogurt and turn it on.'),
    }
  }
}

/** First run and Finish setup share these short reasons. Settings has more detail. */
export function finishSetupReason(k: PermissionKind): string {
  switch (k) {
    case 'mic': return t('Writes down what you say.')
    case 'systemAudio': return t('Writes down what other participants say.')
    case 'calendar': return t('Puts the meeting name and guest list in your notes.')
    case 'notifications': return t('Alerts you before meetings and when calls start.')
    case 'accessibility': return t('Adds speaker names to your transcript.')
  }
}

/** The first run's first and last page: a short headline and one sentence on why it matters */
export const screenCopy = (id: 'welcome' | 'ready'): { title: string; text: string } => id === 'welcome'
  ? { title: t('Take note.'), text: t('Yogurt records calls without joining and writes notes on your computer.') }
  : { title: t('Almost ready'), text: t('Yogurt is setting up transcription on your computer.') }

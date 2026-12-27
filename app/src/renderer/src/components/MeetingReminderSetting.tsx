import { useId } from 'react'
import { t } from '../../../shared/i18n'
import type { MeetingReminders } from '../../../shared/preCall'
import type { CalendarStatus } from '../../../shared/types'
import { SettingsInfo, SettingsLabel, SettingsSelect } from './SettingsKit'

export function MeetingReminderSetting({ value, disabled, calendar, onChange, onConnect }: {
  value: MeetingReminders
  disabled?: boolean
  calendar?: CalendarStatus
  onChange(value: MeetingReminders): void
  onConnect(): void
}) {
  const id = useId()
  const before = value === 'before-calendar'
  return <div className="settings-row meeting-reminder-setting">
    <div className="settings-row-copy">
      <SettingsLabel htmlFor={id} className="settings-label">{t('Meeting reminders')}</SettingsLabel>
      {before ? <SettingsInfo id={`${id}-description`}>{t('Reminds you 3 minutes before, joins with one click and records automatically when the call starts.')}</SettingsInfo>
        : <p id={`${id}-description`} className="settings-description">{value === 'off' ? t('Start and finish recordings yourself.') : t('Asks you to record when a call starts.')}</p>}
    </div>
    <SettingsSelect id={id} data-testid="detect-meetings" aria-describedby={`${id}-description`} value={value} disabled={disabled}
      onValueChange={value => onChange(value as MeetingReminders)} items={[
        { value: 'off', label: t('Off') },
        { value: 'on-call', label: t('When a call starts') },
        { value: 'before-calendar', label: t('Remind, join and record') },
      ]} />
    {before && calendar && calendar !== 'granted' && <div className="meeting-reminder-calendar">
      <p className="settings-description">{calendar === 'denied' ? t('Calendar access is off') : calendar === 'error' ? t("Can't read {calendar}", { calendar: t('Calendar') }) : t('Connect a calendar to get advance reminders.')}</p>
      <button className="workspace-button" onClick={onConnect}>{t('Connect calendar')}</button>
    </div>}
  </div>
}

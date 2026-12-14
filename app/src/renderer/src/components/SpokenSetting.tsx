import { SettingsInfo, SettingsLabel } from './SettingsKit'
import { LoadingContent } from './LoadingContent'
import { SpokenPicker, useSpoken } from './SpokenMenu'
import { t } from '../../../shared/i18n'

/** Meetings and dictation share a spoken language, using the same picker as the transcript. */
export function SpokenSetting({ description, disabled = false }: { description?: string; disabled?: boolean } = {}) {
  const state = useSpoken()
  return (
    <LoadingContent pending={!state[0]}><div className="settings-row">
      <div className="settings-row-copy">
        <SettingsLabel htmlFor="settings-spoken" className="settings-label">{t('Spoken language')}</SettingsLabel>
        <SettingsInfo id="settings-spoken-description">{description ?? t('Pick the language of your meetings for the most accurate transcript. Auto is for meetings that mix languages.')}</SettingsInfo>
      </div>
      <SpokenPicker state={state} settings disabled={disabled} />
    </div></LoadingContent>
  )
}

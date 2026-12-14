import { useId } from 'react'
import { APP_ICON_ALTERNATES, type AppIcon } from '../../../shared/appIcon'
import { dirOf, language, t } from '../../../shared/i18n'
import { onMac, osWords } from '../keys'
import { SettingsInfo, SettingsLabel } from './SettingsKit'
import { ScrollFade } from './ScrollFade'

const previews = import.meta.glob<string>('../assets/app-icons/*.png', { eager: true, query: '?url', import: 'default' })
const preview = (name: string) => previews[`../assets/app-icons/${name}.png`]

export function AppIconPicker({ value, busy, onValueChange }: { value: AppIcon; busy: boolean; onValueChange(value: AppIcon): void }) {
  const name = useId()
  const radio = (icon: AppIcon) => <input type="radio" className="sr-only" name={name} value={icon} checked={value === icon} aria-disabled={busy || undefined}
    onClick={event => { if (busy) event.preventDefault() }} onChange={() => { if (!busy) onValueChange(icon) }}
    onFocus={event => event.currentTarget.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })} />
  return <div className="settings-row settings-icon-row">
    <div className="settings-row-copy">
      <SettingsLabel htmlFor="settings-app-icon" data-settings-keywords={[t('Dynamic'), ...Object.values(APP_ICON_ALTERNATES)].join(' ')}>{t('App icon')}</SettingsLabel>
      <SettingsInfo id="settings-app-icon-description">{osWords({ mac: t('Other icons change only the Dock. Finder and Launchpad show Dynamic.'), other: t('Changes window and taskbar icons while Yogurt is open.') })}</SettingsInfo>
    </div>
    <fieldset role="radiogroup" id="settings-app-icon" className="settings-icon-picker" aria-labelledby="settings-app-icon-label" aria-describedby="settings-app-icon-description" aria-busy={busy || undefined}
      onFocus={event => { if (event.target === event.currentTarget) event.currentTarget.querySelector<HTMLInputElement>('input:checked')?.focus() }}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        if (busy) return
        const radios = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[type=radio]'))
        const current = radios.indexOf(event.target as HTMLInputElement)
        if (current < 0) return
        const rtl = dirOf(language()) === 'rtl'
        const forward = event.key === 'ArrowDown' || event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
        const next = radios[(current + (forward ? 1 : -1) + radios.length) % radios.length]
        next.focus(); next.click()
      }}>
      <label className="settings-icon-tile settings-icon-dynamic">
        {radio('dynamic')}
        <span className="settings-icon-preview" aria-hidden="true"><img src={preview(onMac() ? 'mac-default' : 'dynamic-light')} alt="" /><img src={preview(onMac() ? 'mac-dark' : 'dynamic-dark')} alt="" />{onMac() && <img src={preview('mac-clear')} alt="" />}</span>
        <span>{t('Dynamic')} <span className="settings-icon-default">{t('Default')}</span></span>
      </label>
      <ScrollFade orientation="horizontal"><div className="settings-icon-alternates">
        {Object.entries(APP_ICON_ALTERNATES).map(([icon, title]) => <label key={icon} className="settings-icon-tile">
          {radio(icon as AppIcon)}
          <span className="settings-icon-preview" aria-hidden="true"><img src={preview(icon)} alt="" /></span>
          <span>{title}</span>
        </label>)}
      </div></ScrollFade>
    </fieldset>
  </div>
}

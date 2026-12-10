import { useCallback, useEffect, useState } from 'react'
import type { MicShortcutSettings } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { ShortcutSetting } from './ShortcutSetting'
import { toasts } from './TrashToast'

export function MicShortcutSetting() {
  const [settings, setSettings] = useState<MicShortcutSettings>()
  useEffect(() => {
    const refresh = () => { void window.yogurt.micShortcut.settings().then(setSettings) }
    refresh()
    const off = window.yogurt.micShortcut.onSettings(refresh)
    window.addEventListener('focus', refresh)
    return () => { off(); window.removeEventListener('focus', refresh) }
  }, [])
  const change = useCallback((shortcut: string) => {
    void window.yogurt.micShortcut.set({ shortcut }).then(setSettings)
      .catch(() => toasts.add({ title: t("Couldn't save your changes") }))
  }, [])
  if (!settings) return null
  if (!settings.available) return <div className="settings-row"><div className="settings-row-copy">
    <p className="settings-label">{t('Mute microphone')}</p>
    <p className="settings-description">{t('Global shortcuts are not available on Linux.')}</p>
  </div></div>
  return <ShortcutSetting kind="mic" s={settings} onChange={change} />
}

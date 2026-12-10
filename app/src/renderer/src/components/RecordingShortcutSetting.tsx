import { useCallback, useEffect, useState } from 'react'
import type { RecordingShortcutSettings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { ShortcutSetting } from './ShortcutSetting'
import { toasts } from './TrashToast'

export function RecordingShortcutSetting() {
  const [settings, setSettings] = useState<RecordingShortcutSettings>()
  useEffect(() => {
    const refresh = () => { void window.yogurt.recordingShortcut.settings().then(setSettings) }
    refresh()
    const off = window.yogurt.recordingShortcut.onSettings(refresh)
    window.addEventListener('focus', refresh)
    return () => { off(); window.removeEventListener('focus', refresh) }
  }, [])
  const change = useCallback((shortcut: string) => {
    void window.yogurt.recordingShortcut.set(shortcut).then(setSettings)
      .catch(() => toasts.add({ title: t("Couldn't save your changes") }))
  }, [])
  return settings?.available ? <ShortcutSetting kind="recording" s={settings} onChange={change} /> : null
}

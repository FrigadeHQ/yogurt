import { useCallback, useEffect, useState } from 'react'
import type { RecordingShortcutSettings } from '../../../shared/dictation'
import { ShortcutSetting } from './ShortcutSetting'

export function OpenShortcutSetting() {
  const [settings, setSettings] = useState<RecordingShortcutSettings>()
  useEffect(() => {
    const refresh = () => { void window.yogurt.openShortcut.settings().then(setSettings) }
    refresh()
    const off = window.yogurt.openShortcut.onSettings(refresh)
    window.addEventListener('focus', refresh)
    return () => { off(); window.removeEventListener('focus', refresh) }
  }, [])
  const change = useCallback((shortcut: string) => window.yogurt.openShortcut.set(shortcut).then(next => { setSettings(next); return next }), [])
  return settings?.available ? <ShortcutSetting kind="open" s={settings} onChange={change} /> : null
}

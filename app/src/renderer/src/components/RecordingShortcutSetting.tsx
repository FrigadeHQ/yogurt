import { useCallback, useEffect, useState } from 'react'
import type { RecordingShortcutSettings } from '../../../shared/dictation'
import { ShortcutSetting } from './ShortcutSetting'

export function RecordingShortcutSetting() {
  const [settings, setSettings] = useState<RecordingShortcutSettings>()
  useEffect(() => {
    const refresh = () => { void window.yogurt.recordingShortcut.settings().then(setSettings) }
    refresh()
    const off = window.yogurt.recordingShortcut.onSettings(refresh)
    window.addEventListener('focus', refresh)
    return () => { off(); window.removeEventListener('focus', refresh) }
  }, [])
  const change = useCallback((shortcut: string) => window.yogurt.recordingShortcut.set(shortcut).then(next => { setSettings(next); return next }), [])
  return settings?.available ? <ShortcutSetting kind="recording" s={settings} onChange={change} /> : null
}

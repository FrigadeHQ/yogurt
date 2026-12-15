import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export type NotificationSettings = { authorization: number; alerts: number; style: number }
let bridge: { settings(request: boolean): Promise<NotificationSettings>; dockRecording(on: boolean): void } | undefined
/** Both operations need the current app identity and must run in its main process. */
function macBridge() {
  if (!bridge) {
    const candidates = [process.resourcesPath && join(process.resourcesPath, 'bin/yogurt-notifications.node'),
      join(__dirname, '../../resources/bin/yogurt-notifications.node'), join(__dirname, '../../../resources/bin/yogurt-notifications.node')].filter((s): s is string => !!s)
    const path = candidates.find(existsSync)
    if (!path) throw new Error('Notification permission bridge is missing; rebuild the Mac helpers')
    bridge = createRequire(import.meta.url)(path)
  }
  return bridge!
}
export const macNotificationSettings = (request: boolean): Promise<NotificationSettings> => macBridge().settings(request)
export const macDockRecording = (on: boolean): void => macBridge().dockRecording(on)

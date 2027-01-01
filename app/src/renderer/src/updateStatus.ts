import { useEffect, useState } from 'react'
import { t } from '../../shared/i18n'
import { toasts } from './components/TrashToast'
import type { UpdateStatus } from '../../shared/types'

// The sidebar and Settings share one listener. A broadcast supersedes any earlier status read.
type Snapshot = (UpdateStatus & { restarting?: boolean }) | null | undefined
let status: Snapshot
let revision = 0
let off: (() => void) | undefined
const listeners = new Set<(next: Snapshot) => void>()
function show(next: Snapshot) {
  status = next
  for (const listener of listeners) listener(next)
}
function publish(next: UpdateStatus | null) {
  revision++
  const pending = status?.restarting && next?.state === 'ready' && next.next === status.next
  show(pending ? { ...next, restarting: true } : next)
}

export async function refreshUpdateStatus() {
  const request = ++revision
  const next = await window.yogurt.updates.status().catch(() => null)
  if (request === revision) publish(next)
}

export async function setAutomaticUpdates(on: boolean) {
  const request = revision
  const next = await window.yogurt.updates.set(on)
  if (request === revision) publish(next)
  else if (listeners.size) await refreshUpdateStatus()
}

export function useUpdateStatus() {
  const [snapshot, setSnapshot] = useState<Snapshot>(status)
  useEffect(() => {
    listeners.add(setSnapshot)
    // Catch up if the sidebar received a push while Settings was mounting.
    setSnapshot(status)
    if (!off) off = window.yogurt.updates.onStatus(publish)
    // Opening Settings also retries a failed initial read.
    if (listeners.size === 1 || status === null) void refreshUpdateStatus()
    return () => {
      listeners.delete(setSnapshot)
      if (listeners.size) return
      off?.()
      off = undefined
      status = undefined
      revision++
    }
  }, [])
  return snapshot
}

type RestartBlock = UpdateStatus['restartBlocked']
export function restartReminder(blocked: NonNullable<RestartBlock>) {
  return blocked === 'dictation' ? t('Restart after dictation') : t('Restart after recording')
}

export function restartReason(blocked: NonNullable<RestartBlock>) {
  return blocked === 'dictation' ? t('You can restart after dictation') : t('You can restart after recording')
}

const restartError = 'update-restart-error'

// Lock both controls synchronously. A successful restart ends with the app or a new updater status.
export async function restartUpdate() {
  if (status?.state !== 'ready' || status.restartBlocked || status.restarting) return
  const version = status.next
  show({ ...status, restarting: true })
  toasts.close(restartError)
  let result
  try {
    result = await window.yogurt.updates.restart()
    if (result === true) return
  } catch { /* Report a failed request below. */ }
  if (status?.restarting && status.next === version) show({ ...status, restarting: false })
  if (result !== 'blocked') toasts.add({ type: 'error', id: restartError, data: { testId: restartError }, title: t("Yogurt couldn't restart.") })
}

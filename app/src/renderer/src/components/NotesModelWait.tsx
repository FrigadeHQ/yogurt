import { useEffect, useState, type ReactNode } from 'react'
import type { SetupState } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { notesPercent } from '../notesSetup'
import { osWords } from '../keys'

/** The notes model was removed in Settings → Models: what can't happen without it, and the way back there. */
export function NotesModelMissing({ what }: { what: 'summary' | 'answer' }) {
  // In Ask it reads as Yogurt's reply to the question, not a notice printed into the chat.
  if (what === 'answer') return <div data-testid="notes-model-missing" role="status" dir="auto" className="note-prose chat-answer">
    <p>{osWords({ mac: t('Yogurt can’t answer this on this Mac yet. It needs the notes model, which was removed. Once you download it again, Yogurt will answer this question.'), other: t('Yogurt can’t answer this on this PC yet. It needs the notes model, which was removed. Once you download it again, Yogurt will answer this question.') })}</p>
    <p><button type="button" data-testid="notes-model-missing-settings" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }} onClick={() => window.yogurt.nav.go('/settings/models')}>{t('Download it in Settings')}</button></p>
  </div>
  return <div data-testid="notes-model-missing" role="status" className="flex flex-col items-start gap-2 text-[14px] text-muted">
    <p className="font-medium text-ink">{osWords({ mac: t('No notes model on this Mac'), other: t('No notes model on this PC') })}</p>
    <p>{t('Download it again in Settings to write summaries.')}</p>
    <button type="button" data-testid="notes-model-missing-settings" className="workspace-button" onClick={() => window.yogurt.nav.go('/settings/models')}>{t('Open Settings')}</button>
  </div>
}

/**
 * Waiting notes and answers share the first model's failure and its existing setup retry. downloading: what to show
 * instead while the first notes model is still downloading (every system reports how far it is, as percent).
 */
export function NotesModelWait({ children, downloading, setup: supplied, label, what = 'answer' }: { children: ReactNode; downloading?: (percent: string) => ReactNode; setup?: SetupState | null; label?: string; what?: 'summary' | 'answer' }) {
  const [readSetup, setSetup] = useState<SetupState>()
  const setup = supplied === undefined ? readSetup : supplied
  const [retrying, setRetrying] = useState(false)
  const [retryFailed, setRetryFailed] = useState(false)
  useEffect(() => {
    if (supplied !== undefined) return
    const off = window.yogurt.setup.onState((s) => { setSetup(s); if (!s.notesError) setRetryFailed(false) })
    void window.yogurt.setup.state().then((s) => setSetup((current) => current ?? s))
    return off
  }, [supplied !== undefined])
  useEffect(() => { if (!setup?.notesError) setRetryFailed(false) }, [setup?.notesError])
  const retry = async () => {
    setRetrying(true); setRetryFailed(false)
    try { await window.yogurt.setup.retry() } catch { setRetryFailed(true) }
    finally { setRetrying(false) }
  }
  if (setup?.notesRemoved) return <NotesModelMissing what={what} />
  if (!setup?.notesError) {
    if (downloading && setup && (setup.notesFraction !== undefined || setup.notesDownloading)) return downloading(notesPercent(setup.notesFraction ?? 0))
    return children
  }
  return (
    <div data-testid="notes-model-error" role="status" className="flex flex-col items-start gap-2 text-[14px] text-muted">
      <p className="font-medium text-ink">{label ?? t("The notes model couldn't download.")}</p>
      <p>{setup.notesError}</p>
      <button data-testid="notes-model-retry" onClick={() => void retry()} disabled={retrying} className="text-action">
        {retrying ? t('Retrying…') : t('Retry download')}
      </button>
      {retryFailed && <p className="text-danger">{t("Couldn't restart the download.")}</p>}
    </div>
  )
}

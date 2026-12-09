import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../i18n'

/** last choice seen, so a transcript opened again draws the right way at once instead of flicking over */
let remembered = true

/** Clean or Verbatim: how the transcript reads, kept in settings. The saved words never change either way. */
export function useCleanRead(): [boolean, (on: boolean) => void] {
  const [clean, setClean] = useState(remembered)
  useEffect(() => {
    let on = true
    void window.yogurt.settings.get().then((s) => { if (on) setClean(remembered = s.cleanTranscript) }, () => {})
    return () => { on = false }
  }, [])
  const choose = (next: boolean) => {
    setClean(remembered = next)
    void window.yogurt.settings.setCleanTranscript(next).catch(console.error)
  }
  return [clean, choose]
}

export function TranscriptMode({ clean, onChange }: { clean: boolean; onChange: (clean: boolean) => void }) {
  useLanguage()
  return (
    <div role="group" aria-label={t('How the transcript reads')} data-testid="transcript-mode" className="transcript-mode">
      <button type="button" data-testid="transcript-mode-clean" aria-pressed={clean} className="ghost-btn" title={t('Leaves out filler words and repeats')} onClick={() => onChange(true)}>{t('Clean')}</button>
      <button type="button" data-testid="transcript-mode-verbatim" aria-pressed={!clean} className="ghost-btn" title={t('Every word, as it was heard')} onClick={() => onChange(false)}>{t('Verbatim')}</button>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { Modal, ModalClose } from './Modal'
import { t } from '../../../shared/i18n'

/** At launch, once: another Mac shares its settings in iCloud Drive. Nothing is taken until the person says yes. */
export function ICloudOffer() {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [closing, setClosing] = useState(false)
  const [failed, setFailed] = useState(false)
  const answered = useRef(false)
  useEffect(() => { void window.yogurt.settings.iCloudOffer().then(setShow, () => {}) }, [])
  if (!show) return null
  const yes = async () => {
    setBusy(true); setFailed(false)
    try {
      await window.yogurt.settings.answerICloudOffer(true)
      answered.current = true
      setBusy(false); setClosing(true)
    } catch { setFailed(true); setBusy(false) }
  }
  // Not now, Escape or a click outside: not asked again (the switch is in Settings → General)
  const close = () => {
    if (!answered.current) void window.yogurt.settings.answerICloudOffer(false).catch(() => {})
    setShow(false)
  }
  return (
    <Modal testId="icloud-offer" title={t('Use your settings from iCloud?')} onCancel={close} busy={busy} closing={closing}
      description={t('Yogurt on another Mac shares its appearance, languages, custom words and recording preferences through iCloud Drive. Use them on this Mac too and keep them in sync? Meetings, notes and recordings stay on this Mac.')}>
      {failed && <p className="modal-error" role="alert">{t("Couldn't save your changes")}</p>}
      <div className="modal-actions">
        <button data-testid="icloud-offer-yes" onClick={() => void yes()} disabled={busy} className="modal-button primary">{t('Use iCloud settings')}</button>
        <ModalClose data-testid="icloud-offer-no" data-dialog-cancel disabled={busy} className="workspace-button">{t('Not now')}</ModalClose>
      </div>
    </Modal>
  )
}

/** Turning the switch on while another Mac's settings are already in iCloud Drive: which ones both Macs go on with */
export function ICloudChoice({ onChoose, onDone }: { onChoose(mode: 'take' | 'replace'): void | Promise<void>; onDone(): void }) {
  const [closing, setClosing] = useState(false)
  const choose = (mode: 'take' | 'replace') => { setClosing(true); void onChoose(mode) }
  return (
    <Modal testId="icloud-choice" role="alertdialog" title={t('iCloud already has Yogurt settings')} onCancel={onDone} closing={closing}
      description={t('Another Mac saved its appearance, languages, custom words and recording preferences there. Use them on this Mac, or replace them with this Mac’s settings?')}>
      <div className="modal-actions">
        <button data-testid="icloud-choice-take" onClick={() => choose('take')} disabled={closing} className="modal-button primary">{t('Use iCloud settings')}</button>
        <button data-testid="icloud-choice-replace" onClick={() => choose('replace')} disabled={closing} className="modal-button">{t('Replace with this Mac’s settings')}</button>
        <ModalClose data-testid="icloud-choice-cancel" data-dialog-cancel disabled={closing} className="workspace-button">{t('Cancel')}</ModalClose>
      </div>
    </Modal>
  )
}

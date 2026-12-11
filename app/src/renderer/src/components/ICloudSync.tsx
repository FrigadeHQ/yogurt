import { useState } from 'react'
import { Modal, ModalClose } from './Modal'
import { t } from '../../../shared/i18n'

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

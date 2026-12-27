import { t } from '../../shared/i18n'
import { toasts } from './components/TrashToast'

let pending = false

export async function createNote() {
  if (pending) return
  pending = true
  try { window.yogurt.nav.go(`/note/${await window.yogurt.meetings.createFolderNote()}`) }
  catch { toasts.add({ type: 'error', title: t("Yogurt couldn't start the notes. Try again in a moment.") }) }
  finally { pending = false }
}

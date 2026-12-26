import { t } from '../../shared/i18n'
import { NotesAiError } from './error'

/** Background notes can start before the window is shown. On macOS, a Keychain
 * prompt must only hold up that job. The key stays sealed in Settings. */
export function notesKeyReader(
  platform: NodeJS.Platform,
  storage: { decryptStringAsync: (data: Buffer) => Promise<{ result: string }> },
  open: (sealed: string) => string,
) {
  return async (sealed: string, signal?: AbortSignal): Promise<string> => {
    signal?.throwIfAborted()
    let cancel: (() => void) | undefined
    try {
      if (platform !== 'darwin' || !sealed.startsWith('k:')) return open(sealed)
      const reading = storage.decryptStringAsync(Buffer.from(sealed.slice(2), 'base64'))
      // The OS owns its prompt. Cancelling a job releases the queue immediately
      // and discards the result even if access is granted later.
      if (!signal) return (await reading).result
      const cancelled = new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
      })
      const { result } = await Promise.race([reading, cancelled])
      signal.throwIfAborted()
      return result
    } catch {
      signal?.throwIfAborted()
      throw new NotesAiError(t("Yogurt couldn't open secure storage."))
    } finally {
      if (cancel) signal?.removeEventListener('abort', cancel)
    }
  }
}

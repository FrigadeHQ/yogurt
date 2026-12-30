/** A single manual read, never saved as a preference. The host and path are fixed. */
export type LocalAsr = { port: number; model: string }

export function isLocalAsr(value: unknown): value is LocalAsr {
  if (!value || typeof value !== 'object') return false
  const { port, model } = value as Partial<LocalAsr>
  return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535 &&
    typeof model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)
}

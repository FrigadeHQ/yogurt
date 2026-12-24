import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain } from 'electron'
import { t } from '../../shared/i18n'
import { builtInTemplate, checkTemplate, savedTemplates, templatesOf, type Template, type TemplateSaved } from '../../shared/summaryTemplates'
import { loadSettings, updateSettings } from '../settings'

/**
 * Settings → Summary options: the summary templates, kept in settings.json. A change counts from the next summary on; the
 * ones already written stay as they are until the person has them written again.
 */
export function hookTemplates(d: { settingsFile: string }) {
  // read for every line of a summary being written, so kept here rather than read from the file each time
  let templates = templatesOf(loadSettings(d.settingsFile).summaryTemplates)
  const keep = (next: Template[]) => {
    const saved = savedTemplates(next)
    updateSettings(d.settingsFile, { summaryTemplates: saved.length ? saved : undefined })
    templates = templatesOf(saved)
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('templates:changed', templates)
    return templates
  }
  ipcMain.handle('templates:list', () => templates)
  ipcMain.handle('templates:save', (_e, input: unknown): TemplateSaved => {
    const { template, problem } = checkTemplate(input, templates, t)
    if (!template) return { problem }
    const id = template.id || randomUUID(), saved = { ...template, id }
    return { id, templates: keep(template.id ? templates.map((x) => (x.id === id ? saved : x)) : [...templates, saved]) }
  })
  ipcMain.handle('templates:delete', (_e, id: unknown) => {
    // the built-in ones always stay
    return templates.some((x) => x.id === id && x.custom) ? keep(templates.filter((x) => x.id !== id)) : templates
  })
  ipcMain.handle('templates:reset', (_e, id: unknown) => {
    const was = typeof id === 'string' ? builtInTemplate(id) : undefined
    return was ? keep(templates.map((x) => (x.id === id ? was : x))) : templates
  })
  return { list: (): readonly Template[] => templates }
}

import type { ClipboardEvent } from 'react'
import { saidClipboard } from '../../shared/exportNotes'
import { joinSaid } from '../../shared/transcript'

/** The part of `el` inside the selection, as shown: no time kept for screen readers (.sr-only), no live dots */
function selectedText(selection: Range, el: Element): string {
  const r = document.createRange()
  r.selectNodeContents(el)
  if (selection.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(selection.startContainer, selection.startOffset)
  if (selection.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(selection.endContainer, selection.endOffset)
  const box = document.createElement('div')
  box.append(r.cloneContents())
  box.querySelectorAll('.sr-only, [aria-hidden="true"]').forEach((x) => x.remove())
  return (box.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Copying from the transcript gives one line per turn, "[0:30] Ann Lee: what she said", like Share's Copy transcript,
 * and HTML with the name in bold, so Docs, Slack and Notion keep it. Words picked from inside one turn are just those words.
 */
export function copyAsShown(e: ClipboardEvent<HTMLElement>): void {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return
  const range = sel.getRangeAt(0)
  if (!e.currentTarget.contains(range.commonAncestorContainer)) return
  const turns = [...e.currentTarget.querySelectorAll('[data-testid="transcript-turn"]')].filter((turn) => range.intersectsNode(turn))
  const said = turns.map((turn) => ({
    head: turn.firstElementChild,
    who: turn.querySelector('[data-testid="transcript-who"]')?.textContent?.trim() ?? '',
    time: turn.querySelector('.turn-time')?.textContent?.trim() ?? '',
    text: joinSaid([...turn.querySelectorAll('[data-testid="transcript-bubble"]')].filter((b) => range.intersectsNode(b)).map((b) => selectedText(range, b))),
  })).filter((s) => s.text)
  if (!said.length) return
  const only = said.length === 1 && !(said[0].head && selectedText(range, said[0].head))
  const copied = only ? { text: said[0].text, html: '' } : saidClipboard(said)
  e.clipboardData.setData('text/plain', copied.text)
  if (copied.html) e.clipboardData.setData('text/html', copied.html)
  e.preventDefault()
}

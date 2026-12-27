type Pane = Pick<DOMRect, 'left' | 'right' | 'bottom'>
type Player = Pick<DOMRect, 'height'>
type Ask = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

export function playerPosition(pane: Pane, player: Player, ask: Ask, rtl: boolean) {
  // Shorten the scrubber equally on both sides before moving the player above Ask.
  const centre = (pane.left + pane.right) / 2
  const available = 2 * ((rtl ? centre - ask.right : ask.left - centre) - 12)
  const stacked = available < 320
  const bottom = stacked ? Math.max(70, pane.bottom - ask.top + 12)
    : Math.max(0, pane.bottom - (ask.top + ask.bottom + player.height) / 2)
  // Carry the shadow past the real edge, including when the pill has to stack.
  return { maxWidth: stacked ? undefined : available, bottom, drop: player.height + bottom + 16 }
}

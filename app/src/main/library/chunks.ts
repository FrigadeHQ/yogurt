import { AUDIO_SPEAKER } from '../../shared/audioUpload'
import { micVoice } from '../../shared/micVoice'
import type { Segment } from '../store'
import { transcriptText } from '../notes/enhance'

/**
 * A meeting's transcript cut into pieces of about 300 word-equivalent units, for search across meetings:
 * big enough to hold a point with what led to it, small enough to stay safely inside the embedding model's
 * 2,048-token window for both English and unspaced CJK (Chinese/Japanese/Korean) transcripts.
 */
export const CHUNK_WORDS = 300
/** Bump when chunking rules change so existing stale CJK chunks are rebuilt automatically. */
export const CHUNK_SCHEMA_VERSION = 2

export type Chunk = { startMs: number; endMs: number; text: string; speakers: string[] }

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const SENTENCE_SPLIT_RE = /[^。！？!?；;\n]+[。！？!?；;\n]*/gu
const CLAUSE_SPLIT_RE = /[^，,、\s]+[，,、\s]*/gu

const who = (s: Segment) => (s.speaker === AUDIO_SPEAKER ? 'Audio' : s.track === 'me' ? micVoice(s) ?? 'You' : s.speaker || 'Them')

/**
 * Word-equivalent length that treats space-separated Latin words as 1 unit each
 * and unspaced CJK characters as 0.7 units each (~428 CJK chars ≈ 300 units ≈ 600–750 tokens).
 * Keeps English behavior identical to whitespace word counting while preventing huge unspaced Chinese chunks.
 */
export function countChunkUnits(text: string): number {
  const cjkMatches = text.match(CJK_RE)
  const cjkUnits = cjkMatches ? Math.ceil(cjkMatches.length * 0.7) : 0
  const nonCjk = cjkMatches ? text.replace(CJK_RE, ' ') : text
  const spaceWords = nonCjk.split(/\s+/).filter(Boolean).length
  return spaceWords + cjkUnits
}

/**
 * Split an oversized single segment along sentence/clause boundaries without dropping any characters.
 * Preserves the parent segment's speaker and timestamps so every sentence remains traceable.
 */
function splitOversizedSegment(seg: Segment, maxUnits: number): Segment[] {
  if (countChunkUnits(seg.text) <= maxUnits) return [seg]
  const sentences = seg.text.match(SENTENCE_SPLIT_RE) ?? [seg.text]
  const pieces: string[] = []
  let current = ''

  const pushPiece = (piece: string) => {
    const trimmed = piece.trim()
    if (trimmed) pieces.push(trimmed)
  }

  for (const sent of sentences) {
    if (countChunkUnits(sent) > maxUnits) {
      if (current) { pushPiece(current); current = '' }
      const clauses = sent.match(CLAUSE_SPLIT_RE) ?? [sent]
      let clauseAcc = ''
      for (const clause of clauses) {
        if (countChunkUnits(clause) > maxUnits) {
          if (clauseAcc) { pushPiece(clauseAcc); clauseAcc = '' }
          // Hard split on character boundary as last resort (zero truncation).
          const chars = [...clause]
          let buf = ''
          for (const ch of chars) {
            if (buf && countChunkUnits(buf + ch) > maxUnits) {
              pushPiece(buf)
              buf = ch
            } else {
              buf += ch
            }
          }
          if (buf) pushPiece(buf)
          continue
        }
        if (clauseAcc && countChunkUnits(clauseAcc + clause) > maxUnits) {
          pushPiece(clauseAcc)
          clauseAcc = clause
        } else {
          clauseAcc += clause
        }
      }
      if (clauseAcc) pushPiece(clauseAcc)
      continue
    }
    if (current && countChunkUnits(current + sent) > maxUnits) {
      pushPiece(current)
      current = sent
    } else {
      current += sent
    }
  }
  if (current) pushPiece(current)
  if (pieces.length <= 1) return [seg]

  const totalChars = pieces.reduce((n, p) => n + p.length, 0) || 1
  const span = Math.max(0, seg.endMs - seg.startMs)
  let offsetChars = 0
  return pieces.map((text, idx) => {
    const startMs = seg.startMs + Math.round((offsetChars / totalChars) * span)
    offsetChars += text.length
    const endMs = idx === pieces.length - 1 ? seg.endMs : Math.max(startMs, seg.startMs + Math.round((offsetChars / totalChars) * span))
    return { ...seg, text, startMs, endMs }
  })
}

/** segments: the meeting's visible lines, in order (hidden echo lines are left out by the store) */
export function chunkTranscript(segments: Segment[]): Chunk[] {
  const expanded = segments.flatMap((s) => splitOversizedSegment(s, CHUNK_WORDS))
  // turns, and a turn too long for one chunk as runs of its lines
  const units: Segment[][] = []
  for (const s of expanded) {
    const last = units.at(-1)
    const words = last ? last.reduce((n, x) => n + countChunkUnits(x.text), 0) : 0
    if (last && who(last[0]) === who(s) && words + countChunkUnits(s.text) <= CHUNK_WORDS) last.push(s)
    else units.push([s])
  }
  const chunks: Segment[][] = []
  let size = 0
  for (const u of units) {
    const n = u.reduce((k, x) => k + countChunkUnits(x.text), 0)
    const last = chunks.at(-1)
    if (last && size + n <= CHUNK_WORDS) { last.push(...u); size += n } else { chunks.push([...u]); size = n }
  }
  return chunks.map((c) => ({
    startMs: c[0].startMs, endMs: Math.max(...c.map((s) => s.endMs)), text: transcriptText(c), speakers: [...new Set(c.filter((s) => s.speaker !== AUDIO_SPEAKER).map(who))],
  }))
}

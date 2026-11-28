import { splitSentences } from './tokens'

export interface ChunkOptions {
  /** Target maximum characters per chunk. */
  maxChars?: number
  /** Characters of trailing context repeated at the start of the next chunk. */
  overlapChars?: number
}

/**
 * Sentence-aware chunker. Keeps sentences intact where possible so that
 * citation quotes (which must be verbatim substrings of a chunk) stay valid.
 */
export function chunkText(text: string, opts: ChunkOptions = {}): string[] {
  const maxChars = opts.maxChars ?? 900
  const overlapChars = opts.overlapChars ?? 150
  const sentences = splitSentences(text).flatMap((s) => hardSplit(s, maxChars))
  const chunks: string[] = []
  let current: string[] = []
  let size = 0
  for (const s of sentences) {
    if (size + s.length + 1 > maxChars && current.length > 0) {
      chunks.push(current.join(' '))
      // Carry trailing sentences forward as overlap.
      const carry: string[] = []
      let carrySize = 0
      for (let i = current.length - 1; i >= 0; i--) {
        const sent = current[i]!
        if (carrySize + sent.length > overlapChars) break
        carry.unshift(sent)
        carrySize += sent.length + 1
      }
      current = carry
      size = carrySize
    }
    current.push(s)
    size += s.length + 1
  }
  if (current.length > 0) chunks.push(current.join(' '))
  return chunks.filter((c) => c.trim().length > 0)
}

function hardSplit(s: string, max: number): string[] {
  if (s.length <= max) return [s]
  const out: string[] = []
  let rest = s
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max)
    if (cut < max * 0.5) cut = max
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

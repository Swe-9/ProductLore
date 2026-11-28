/**
 * Turns an uploaded file into plain text for ingestion.
 *
 * Supported: .txt .md .csv .tsv .json .html, .pdf, .docx, .xlsx.
 * Images (.png .jpg .webp .gif) are accepted as *attachments*: they are kept
 * (size-limited) and shown on the record, and their file name and caption are
 * indexed. Image content is not sent to any AI service.
 *
 * Everything extracted is still untrusted text: it goes through the normal
 * ingestion pipeline (sanitising, prompt-injection screening, quarantine).
 */
import 'server-only'

import { MAX_IMAGE_BYTES, MAX_UPLOAD_BYTES } from './limits'

export { MAX_IMAGE_BYTES, MAX_UPLOAD_BYTES }

export const ACCEPT_DOCS = '.txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.pdf,.docx,.xlsx,text/*,application/pdf'
export const ACCEPT_IMAGES = '.png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif'
export const ACCEPT_ALL = `${ACCEPT_DOCS},${ACCEPT_IMAGES}`

export class FileError extends Error {}

export type Extracted =
  | { kind: 'text'; text: string; format: string; pages?: number; rows?: number }
  | { kind: 'image'; mime: string; dataUrl: string; bytes: number }

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }

/** Checks the real file signature, not just the extension. */
function sniff(buf: Uint8Array): string | null {
  const b = buf
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return 'zip' // docx / xlsx
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'webp'
  return null
}

function csvToText(raw: string, sep: string): { text: string; rows: number } {
  // Rows become "Header: value; Header: value" lines so each row is searchable and quotable.
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim())
  const parse = (l: string) => {
    const out: string[] = []
    let cur = ''
    let q = false
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]!
      if (ch === '"') {
        if (q && l[i + 1] === '"') {
          cur += '"'
          i++
        } else q = !q
      } else if (ch === sep && !q) {
        out.push(cur)
        cur = ''
      } else cur += ch
    }
    out.push(cur)
    return out.map((c) => c.trim())
  }
  const [head, ...body] = lines
  if (!head) return { text: '', rows: 0 }
  const cols = parse(head)
  const rows = body.slice(0, 5000).map((l) => {
    const cells = parse(l)
    return cols.map((c, i) => (cells[i] ? `${c || `Column ${i + 1}`}: ${cells[i]}` : '')).filter(Boolean).join('; ')
  })
  return { text: [`Columns: ${cols.join(', ')}`, ...rows].join('\n'), rows: rows.length }
}

export async function extractFile(file: File): Promise<Extracted> {
  if (file.size === 0) throw new FileError('The file is empty.')
  if (file.size > MAX_UPLOAD_BYTES) throw new FileError('Files must be under 10 MB.')
  const ext = (file.name.split('.').pop() ?? '').toLowerCase()
  const buf = new Uint8Array(await file.arrayBuffer())
  const sig = sniff(buf)

  if (IMAGE_MIME[ext]) {
    if (sig !== (ext === 'jpeg' ? 'jpg' : ext)) throw new FileError('That image file looks damaged or is not really an image.')
    if (file.size > MAX_IMAGE_BYTES) throw new FileError('Images must be under 3 MB.')
    return { kind: 'image', mime: IMAGE_MIME[ext]!, dataUrl: `data:${IMAGE_MIME[ext]};base64,${Buffer.from(buf).toString('base64')}`, bytes: file.size }
  }

  if (ext === 'pdf') {
    if (sig !== 'pdf') throw new FileError('That PDF looks damaged.')
    const { extractText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(buf)
    const { totalPages, text } = await extractText(pdf, { mergePages: false })
    const pages = (text as string[]).map((t, i) => `[Page ${i + 1}]\n${t.trim()}`).filter((t) => t.length > 10)
    if (!pages.length) throw new FileError('No text found in this PDF (it may be a scanned image).')
    return { kind: 'text', text: pages.join('\n\n'), format: 'PDF', pages: totalPages }
  }

  if (ext === 'docx') {
    if (sig !== 'zip') throw new FileError('That Word file looks damaged.')
    const mammoth = await import('mammoth')
    const r = await mammoth.extractRawText({ buffer: Buffer.from(buf) })
    if (!r.value.trim()) throw new FileError('No text found in this Word document.')
    return { kind: 'text', text: r.value, format: 'Word' }
  }

  if (ext === 'xlsx') {
    if (sig !== 'zip') throw new FileError('That Excel file looks damaged.')
    const { default: readXlsx, readSheetNames } = await import('read-excel-file/node')
    const names = await readSheetNames(Buffer.from(buf))
    const parts: string[] = []
    let total = 0
    for (const name of names.slice(0, 10)) {
      const rows = await readXlsx(Buffer.from(buf), { sheet: name })
      const csv = rows.map((r) => r.map((c) => (c === null ? '' : `"${String(c instanceof Date ? c.toISOString().slice(0, 10) : c).replace(/"/g, '""')}"`)).join(',')).join('\n')
      const t = csvToText(csv, ',')
      total += t.rows
      parts.push(`[Sheet: ${name}]\n${t.text}`)
    }
    return { kind: 'text', text: parts.join('\n\n'), format: 'Excel', rows: total }
  }

  if (['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm'].includes(ext) || file.type.startsWith('text/')) {
    if (sig === 'pdf' || sig === 'zip' || sig === 'png' || sig === 'jpg') throw new FileError('The file extension does not match its contents.')
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
    if (ext === 'csv' || ext === 'tsv') {
      const t = csvToText(text, ext === 'tsv' ? '\t' : ',')
      return { kind: 'text', text: t.text, format: ext.toUpperCase(), rows: t.rows }
    }
    if (ext === 'html' || ext === 'htm') text = text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
    if (ext === 'json') {
      try {
        text = JSON.stringify(JSON.parse(text), null, 1)
      } catch {
        // keep raw
      }
    }
    return { kind: 'text', text, format: ext === 'md' || ext === 'markdown' ? 'Markdown' : ext.toUpperCase() || 'Text' }
  }

  throw new FileError('Unsupported file type. Use PDF, Word (.docx), Excel (.xlsx), CSV, text, Markdown, JSON, HTML or an image.')
}

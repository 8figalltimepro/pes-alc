/**
 * Instruction-document intake.
 *
 * The ledger's requirement quotes are checked against this extracted text, so
 * the text must come from the files themselves (or, for a scanned brief, from
 * the text the agent or user transcribed). Supported without any dependency:
 * txt, md, ipynb, docx. PDF uses `pdftotext` when present, then Python `pypdf`.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { binaryCandidates, isFile, readBuffer, readText, removeFile, sha256, tempDir, writeBuffer, writeText } from './util.js'
import { readZip } from './docx/zip.js'
import { findAll, findFirst, parseXml, textContent } from './docx/xml.js'
import { saveSecurity, screenPart, summariseFindings } from './injection.js'

/** Extensions accepted by {@link extractBriefText}. */
export const BRIEF_EXTENSIONS = ['.txt', '.md', '.markdown', '.docx', '.pdf', '.ipynb', '.csv', '.json']

/** Result of extracting one or more brief files. */
export class BriefError extends Error {
  constructor(message, hint = undefined) {
    super(message)
    this.name = 'BriefError'
    this.hint = hint
  }
}

/** Extract text from a plain-text file. */
function textOfTextFile(buffer) {
  return buffer.toString('utf8')
}

/** Extract paragraphs and table rows from a DOCX buffer. */
export function textOfDocx(buffer) {
  const files = readZip(buffer)
  const xml = files.get('word/document.xml')?.toString('utf8')
  if (xml === undefined) throw new BriefError('This DOCX has no word/document.xml; re-export it or pass the brief text with --text.')
  const body = findFirst(parseXml(xml), 'w:body')
  const lines = []
  const walk = (node) => {
    for (const child of node?.children ?? []) {
      if (child.name === 'w:p') {
        const text = findAll(child, 'w:t').map(part => textContent(part)).join('')
        if (text.trim() !== '') lines.push(text)
      } else if (child.name === 'w:tbl') {
        for (const row of findAll(child, 'w:tr')) {
          const cells = row.children
            .filter(cell => cell.name === 'w:tc')
            .map(cell => findAll(cell, 'w:t').map(part => textContent(part)).join('').trim())
          if (cells.some(cell => cell !== '')) lines.push(cells.join(' | '))
        }
      } else {
        walk(child)
      }
    }
  }
  walk(body)
  return lines.join('\n')
}

/** Extract Markdown and code cells from a Jupyter notebook. */
export function textOfNotebook(buffer) {
  const notebook = JSON.parse(buffer.toString('utf8'))
  const parts = []
  for (const cell of notebook.cells ?? []) {
    const source = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source ?? '')
    if (source.trim() === '') continue
    parts.push(cell.cell_type === 'code' ? `[code]\n${source}` : source)
  }
  return parts.join('\n\n')
}

/** Resolve helpers at call time so PATH changes and Windows installs are honoured. */
function pdfToTextCandidates() {
  return binaryCandidates(['pdftotext'], ['/opt/homebrew/bin/pdftotext', '/usr/local/bin/pdftotext', '/usr/bin/pdftotext'])
}

function pythonCandidates() {
  return binaryCandidates(['python3', 'python'], ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'])
}

/** Run the first candidate that works, returning its result or undefined. */
function runFirst(candidates, args, options = {}) {
  for (const binary of candidates) {
    try {
      const result = spawnSync(binary, args, { encoding: 'utf8', timeout: options.timeoutMs ?? 120000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } })
      if (result.status === 0 && typeof result.stdout === 'string') return result
    } catch {
      // Try the next candidate.
    }
  }
  return undefined
}

/** Python one-liner that extracts PDF text through pypdf/PyPDF2. */
const PYPDF_SCRIPT = [
  'import sys',
  'try:',
  '    from pypdf import PdfReader',
  'except Exception:',
  '    from PyPDF2 import PdfReader',
  'reader = PdfReader(sys.argv[1])',
  'print("\\n\\f".join((page.extract_text() or "") for page in reader.pages))',
].join('\n')

/** Extract text from a PDF with pdftotext, then pypdf, then fail with a hint. */
export function textOfPdf(buffer, file) {
  const temporary = path.join(tempDir(), `pes-alc-brief-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}.pdf`)
  // PDFs are binary: writing them through a UTF-8 text helper corrupts the file.
  writeBuffer(temporary, buffer)
  try {
    const pdftotext = runFirst(pdfToTextCandidates(), ['-layout', temporary, '-'])
    if (pdftotext !== undefined && pdftotext.stdout.trim() !== '') return pdftotext.stdout
    const python = runFirst(pythonCandidates(), ['-c', PYPDF_SCRIPT, temporary])
    if (python !== undefined && python.stdout.trim() !== '') return python.stdout
  } finally {
    removeFile(temporary)
  }
  throw new BriefError(
    `${path.basename(file)} has no extractable text. It is probably a scanned image PDF, or no PDF reader is installed.`,
    'If it is scanned, OCR it (or read the text yourself) and pass the result to `pes-alc brief --document-text-file <file>` (never as --text). Otherwise install poppler (pdftotext) or Python pypdf. PES-ALC does not guess at a brief it cannot read.',
  )
}

/**
 * Extract the text of every brief file.
 * @param files - absolute paths.
 * @returns `{ text, parts, pages }` where pages splits PDF form feeds.
 */
export function extractBrief(files, options = {}) {
  const parts = []
  const pages = []
  for (const file of files) {
    const buffer = readBuffer(file)
    if (buffer === undefined) throw new BriefError(`Brief file not found or unreadable: ${file}`)
    const extension = path.extname(file).toLowerCase()
    let text
    if (['.txt', '.md', '.markdown', '.csv', '.json'].includes(extension)) text = textOfTextFile(buffer)
    else if (extension === '.docx') text = textOfDocx(buffer)
    else if (extension === '.ipynb') text = textOfNotebook(buffer)
    else if (extension === '.pdf') {
      text = textOfPdf(buffer, file)
      const pageTexts = text.split(/\f/)
      pageTexts.forEach((pageText, index) => pages.push({ file, page: index + 1, text: pageText }))
    } else throw new BriefError(`Unsupported brief type: ${extension} (${file})`, `Supported: ${BRIEF_EXTENSIONS.join(', ')}. Convert it or pass its text directly.`)
    const label = options.labDir !== undefined ? path.relative(options.labDir, file).replace(/\\/g, '/') : file
    const screened = screenPart({ file: label, kind: extension.replace('.', '') || 'text', fullText: text, buffer })
    parts.push({
      file,
      relative: label,
      characters: text.length,
      text,
      safeText: screened.safeText === '' ? text : screened.safeText,
      findings: screened.findings ?? [],
      engine: screened.engine,
    })
  }
  const combined = parts
    .map(part => `===== ${path.basename(part.file)} =====\n${part.text.trim()}`)
    .join('\n\n')
  const safeCombined = parts
    .map(part => `===== ${path.basename(part.file)} =====\n${part.safeText.trim()}`)
    .join('\n\n')
  return { text: combined, safeText: safeCombined, parts, pages }
}

/** Normalize whitespace and case for quote containment. */
export function normalizeForQuote(text) {
  return String(text ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** Whether a ledger quote really appears in the extracted brief text. */
export function quoteContained(quote, briefText) {
  const needle = normalizeForQuote(quote)
  if (needle === '') return false
  return normalizeForQuote(briefText).includes(needle)
}

/**
 * Store extracted brief text in `.pes-alc/brief.txt` and return its summary.
 * @param stateDir - the lab state directory.
 * @param files - brief file paths.
 * @returns summary object.
 */
export function saveBrief(stateDir, files, options = {}) {
  const usable = files.filter(file => isFile(file))
  const missing = files.filter(file => !isFile(file))
  if (usable.length === 0) throw new BriefError(`No brief files found. Looked for: ${files.join(', ')}.`)
  const extracted = extractBrief(usable, { labDir: options.labDir })
  const briefFile = path.join(stateDir, 'brief.txt')
  const safeFile = path.join(stateDir, 'brief-safe.txt')
  writeText(briefFile, extracted.text)
  const guard = options.guard ?? true
  writeText(safeFile, guard ? extracted.safeText : extracted.text)
  let security
  if (guard) {
    const allFindings = extracted.parts.flatMap(part => part.findings ?? [])
    const sources = extracted.parts.map(part => {
      const buffer = readBuffer(part.file)
      return {
        path: part.relative,
        kind: path.extname(part.file).replace('.', '') || 'text',
        sha256: buffer === undefined ? '' : sha256(buffer),
        bytes: buffer?.length ?? 0,
        findings: (part.findings ?? []).length,
        characters: part.characters,
      }
    })
    const notes = []
    const unsafeParts = extracted.parts.filter(part => (part.findings ?? []).length > 0)
    for (const part of unsafeParts) notes.push(`${part.relative}: ${part.findings.length} finding(s)`)
    security = saveSecurity(stateDir, { sources, findings: allFindings, notes })
  }
  return {
    briefFile,
    safeFile,
    files: extracted.parts.map(part => ({ file: part.file, characters: part.characters, findings: (part.findings ?? []).length })),
    missing,
    characters: extracted.text.length,
    safeCharacters: (guard ? extracted.safeText : extracted.text).length,
    sha256: sha256(extracted.text),
    safeSha256: sha256(guard ? extracted.safeText : extracted.text),
    extraction: usable.some(file => file.toLowerCase().endsWith('.pdf')) ? 'pdf' : 'native',
    pages: extracted.pages.length,
    security: security === undefined ? undefined : { summary: summariseFindings(extracted.parts.flatMap(part => part.findings ?? [])), findings: extracted.parts.flatMap(part => part.findings ?? []).length },
  }
}

/** Read the stored brief text, or `undefined`. */
export function readBrief(stateDir) {
  return readText(path.join(stateDir, 'brief.txt'), undefined)
}

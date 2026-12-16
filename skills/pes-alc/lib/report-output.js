/**
 * Report output: the DOCX is the source of truth for writing, and the final
 * deliverable. The DOCX is always built with Node built-ins; when LibreOffice
 * is available, an automatic PDF copy is converted from it. When it is not,
 * the DOCX itself is the final report and the gate accepts it.
 *
 * `.pes-alc/report-build.json` records the DOCX hash and the final format so
 * the gate (G15) verifies that the delivered report matches the current DOCX.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { binaryCandidates, ensureDir, findExecutable, isFile, readBuffer, readJson, removeFile, sha256, sleepSync, writeJson } from './util.js'

/** Build manifest file in the state directory. */
export const REPORT_BUILD_FILE = 'report-build.json'

/** LibreOffice candidates on all three platforms (the command is resolved at call time). */
export function sofficeCandidates() {
  const extras = []
  const override = String(process.env.PES_ALC_SOFFICE ?? '').trim()
  if (override !== '') extras.push(override)
  if (process.platform === 'darwin') extras.push('/Applications/LibreOffice.app/Contents/MacOS/soffice')
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
    for (const root of roots) {
      extras.push(path.join(root, 'LibreOffice', 'program', 'soffice.exe'))
      extras.push(path.join(root, 'LibreOffice', 'program', 'soffice.com'))
    }
  }
  extras.push('/opt/homebrew/bin/soffice', '/usr/local/bin/soffice', '/usr/bin/soffice')
  return binaryCandidates(['soffice', 'libreoffice'], extras)
}

/** First LibreOffice executable that exists on this machine, or undefined. */
export function findSoffice() {
  const candidates = sofficeCandidates()
  const existing = candidates.find(candidate => path.isAbsolute(candidate) ? isFile(candidate) : findExecutable(candidate) !== undefined)
  return existing
}

function pdftotextCandidates() {
  return binaryCandidates(['pdftotext'], ['/opt/homebrew/bin/pdftotext', '/usr/local/bin/pdftotext', '/usr/bin/pdftotext'])
}

function pdfinfoCandidates() {
  return binaryCandidates(['pdfinfo'], ['/opt/homebrew/bin/pdfinfo', '/usr/local/bin/pdfinfo', '/usr/bin/pdfinfo'])
}

function pythonCandidates() {
  return binaryCandidates(['python3', 'python'], ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'])
}

/** Whether the final PDF conversion is enabled. */
export function reportPdfEnabled(config = {}) {
  return config.reportPdf !== false
}

/** Resolve the final report format from configuration and LibreOffice availability. */
export function resolveReportFormat(config = {}, sofficeAvailable = findSoffice() !== undefined) {
  return reportPdfEnabled(config) && sofficeAvailable ? 'pdf' : 'docx'
}

/** Run the first candidate binary that exists and succeeds. */
function runFirst(candidates, args, options = {}) {
  for (const binary of candidates) {
    try {
      const result = spawnSync(binary, args, { encoding: 'utf8', timeout: options.timeoutMs ?? 180000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } })
      if (result.status === 0) return { binary, ...result }
    } catch {
      // Try the next candidate.
    }
  }
  return undefined
}

/** Read the page count of a PDF, falling back to pdftotext/pypdf. */
export function pdfPageCount(file) {
  const info = runFirst(pdfinfoCandidates(), [file], { timeoutMs: 60000 })
  if (info !== undefined) {
    const match = String(info.stdout ?? '').match(/^Pages:\s+(\d+)/m)
    if (match !== null) return Number(match[1])
  }
  const script = [
    'import sys',
    'try:',
    '    from pypdf import PdfReader',
    'except Exception:',
    '    from PyPDF2 import PdfReader',
    'print(len(PdfReader(sys.argv[1]).pages))',
  ].join('\n')
  const python = runFirst(pythonCandidates(), ['-c', script, file], { timeoutMs: 60000 })
  if (python !== undefined) {
    const pages = Number.parseInt(String(python.stdout ?? '').trim(), 10)
    if (Number.isFinite(pages)) return pages
  }
  return undefined
}

/** Extract text from a PDF for the PDF/DOCX consistency check. */
export function pdfText(file) {
  const run = runFirst(pdftotextCandidates(), ['-layout', file, '-'], { timeoutMs: 60000 })
  return run === undefined ? undefined : String(run.stdout ?? '')
}

/**
 * Convert a DOCX to PDF next to it.
 * @returns `{ ok, pdfPath, tool, error }`.
 */
export function convertDocxToPdf(docxPath) {
  if (!isFile(docxPath)) return { ok: false, pdfPath: undefined, error: `DOCX not found: ${docxPath}` }
  const pdfPath = `${docxPath.slice(0, docxPath.length - path.extname(docxPath).length)}.pdf`
  // Remove a stale PDF so a failed conversion cannot be mistaken for success.
  removeFile(pdfPath)
  // A private LibreOffice profile lets parallel agents convert at the same time;
  // the shared default profile takes a lock and silently produces no file.
  const profile = mkdtempSync(path.join(tmpdir(), 'pes-alc-lo-profile-'))
  const args = [
    `-env:UserInstallation=${pathToFileURL(profile).href}`,
    '--headless',
    '--norestore',
    '--convert-to',
    'pdf',
    '--outdir',
    path.dirname(docxPath),
    docxPath,
  ]
  let run
  try {
    run = runFirst(sofficeCandidates(), args)
    if (run !== undefined && !isFile(pdfPath)) {
      // One retry covers a first-launch race on a fresh profile.
      sleepSync(500)
      run = runFirst(sofficeCandidates(), args)
    }
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true })
    } catch {
      // A leftover profile directory is harmless.
    }
  }
  if (run === undefined) {
    return {
      ok: false,
      pdfPath: undefined,
      error: 'LibreOffice was not found, so a PDF copy cannot be made. The DOCX is the final report; install LibreOffice and run "pes-alc report pdf", or open the DOCX in Word/Google Docs and export it to PDF.',
    }
  }
  if (!isFile(pdfPath)) {
    return { ok: false, pdfPath: undefined, error: `LibreOffice ran but produced no PDF. ${String(run.stderr ?? '').slice(0, 400)}`.trim() }
  }
  return { ok: true, pdfPath, tool: run.binary }
}

/** Read the build manifest. */
export function readReportBuild(stateDir) {
  return readJson(path.join(stateDir, REPORT_BUILD_FILE), undefined)
}

function slash(file) {
  return String(file).split(path.sep).join('/')
}

function docxRecord(labDir, docxPath, buffer) {
  return {
    path: slash(path.relative(labDir, docxPath)),
    sha256: sha256(buffer),
    bytes: buffer.length,
  }
}

/** Remove the conventional sibling PDF left by an earlier build. */
function removeSiblingPdf(docxPath) {
  const base = docxPath.slice(0, docxPath.length - path.extname(docxPath).length)
  removeFile(base + '.pdf')
}

/** Write a DOCX-final manifest after a build with no PDF copy. */
function writeDocxFinalManifest({ labDir, stateDir, docxPath, note }) {
  const docxBuffer = readBuffer(docxPath)
  if (docxBuffer === undefined) return { ok: false, error: 'Could not read the built DOCX back for hashing.' }
  const manifest = {
    version: 2,
    builtAt: new Date().toISOString(),
    finalFormat: 'docx',
    docx: docxRecord(labDir, docxPath, docxBuffer),
    pdf: null,
    tool: null,
    note: note ?? '',
  }
  ensureDir(stateDir)
  writeJson(path.join(stateDir, REPORT_BUILD_FILE), manifest)
  return { ok: true, finalFormat: 'docx', pdfPath: undefined, pages: undefined, manifest }
}

/** Write a PDF-final manifest from a finished conversion. */
function writePdfManifest({ labDir, stateDir, docxPath, converted, pages }) {
  const docxBuffer = readBuffer(docxPath)
  const pdfBuffer = readBuffer(converted.pdfPath)
  if (docxBuffer === undefined || pdfBuffer === undefined) {
    return { ok: false, pdfPath: converted.pdfPath, error: 'Could not read the built files back for hashing.' }
  }
  const manifest = {
    version: 2,
    builtAt: new Date().toISOString(),
    finalFormat: 'pdf',
    docx: docxRecord(labDir, docxPath, docxBuffer),
    pdf: {
      path: slash(path.relative(labDir, converted.pdfPath)),
      sha256: sha256(pdfBuffer),
      bytes: pdfBuffer.length,
      pages: pages ?? null,
    },
    tool: converted.tool ?? 'soffice',
  }
  ensureDir(stateDir)
  writeJson(path.join(stateDir, REPORT_BUILD_FILE), manifest)
  return { ok: true, finalFormat: 'pdf', pdfPath: converted.pdfPath, tool: converted.tool, pages, manifest }
}

/**
 * Convert the DOCX to PDF and record the build manifest. Used by the explicit
 * "report pdf" action; the automatic "report build" path uses buildReportOutput.
 * @returns { ok, pdfPath, tool, pages, manifest, error }
 */
export function buildReportPdf({ labDir, stateDir, docxPath }) {
  const converted = convertDocxToPdf(docxPath)
  if (!converted.ok) return converted
  return writePdfManifest({ labDir, stateDir, docxPath, converted, pages: pdfPageCount(converted.pdfPath) })
}

/**
 * Build the final report output after the DOCX has been written.
 *
 * DOCX is always the deliverable. When LibreOffice is available and PDF export
 * is not disabled, a PDF copy with the same base name is also produced and
 * becomes the final format. Otherwise (or if automatic conversion fails) the
 * DOCX is the final format and any stale sibling PDF from an earlier build is
 * removed so it cannot be mistaken for current output.
 *
 * @param options - labDir, stateDir, docxPath, config; tests may inject
 *   available and convert.
 * @returns { ok, finalFormat, docxPath?, pdfPath?, pages?, tool?, manifest?, error?, pdfError? }
 */
export function buildReportOutput({ labDir, stateDir, docxPath, config = {}, available = findSoffice() !== undefined, convert = convertDocxToPdf }) {
  if (!isFile(docxPath)) return { ok: false, error: 'DOCX not found: ' + docxPath }
  if (!reportPdfEnabled(config)) {
    removeSiblingPdf(docxPath)
    const built = writeDocxFinalManifest({ labDir, stateDir, docxPath, note: 'PDF export disabled by configuration; DOCX is the final report.' })
    return built.ok ? { ...built, docxPath } : built
  }
  if (!available) {
    removeSiblingPdf(docxPath)
    const built = writeDocxFinalManifest({ labDir, stateDir, docxPath, note: 'LibreOffice was not found; DOCX is the final report.' })
    return built.ok ? { ...built, docxPath } : built
  }
  let converted
  try {
    converted = convert(docxPath)
  } catch (error) {
    converted = { ok: false, error: error?.message ?? String(error) }
  }
  if (converted.ok) {
    const built = writePdfManifest({ labDir, stateDir, docxPath, converted, pages: pdfPageCount(converted.pdfPath) })
    return built.ok ? { ...built, docxPath } : built
  }
  removeSiblingPdf(docxPath)
  const built = writeDocxFinalManifest({ labDir, stateDir, docxPath, note: (converted.error ?? 'PDF conversion failed') + ' DOCX is the final report.' })
  return built.ok ? { ...built, docxPath, pdfError: converted.error } : built
}

/** Last modification time, or 0. */
function mtime(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Collapse whitespace so a heading that wraps to a second PDF line still
 * matches the same text written on one line in the DOCX.
 */
export function flattenPdfText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** Whether the extracted PDF text contains an expected title or heading. */
export function pdfTextShows(text, expected) {
  const wanted = flattenPdfText(expected)
  return wanted !== '' && flattenPdfText(text).includes(wanted)
}

/**
 * Verify the delivered report against the current DOCX.
 *
 * PDF-final manifests are checked as before (PDF exists, hashes match, pages
 * readable). DOCX-final manifests are accepted when the DOCX still matches the
 * recorded build hash, so no LibreOffice install is required to finish.
 *
 * @returns { ok, errors, warnings, manifest, pages, finalFormat }
 */
export function verifyReportOutput({ labDir, stateDir, docxPath, expectedTitle, expectedSections = [] }) {
  const errors = []
  const warnings = []
  const manifest = readReportBuild(stateDir)
  if (manifest === undefined) {
    return {
      ok: false,
      errors: ['No report build manifest. Run "pes-alc report build" so the report is produced.'],
      warnings,
      manifest: undefined,
      pages: undefined,
      finalFormat: undefined,
    }
  }
  const finalFormat = manifest.finalFormat === 'pdf' || manifest.finalFormat === 'docx'
    ? manifest.finalFormat
    : (manifest.pdf?.path ? 'pdf' : 'docx')
  const docxExists = isFile(docxPath)
  if (!docxExists) errors.push('The report DOCX source is missing: ' + slash(path.relative(labDir, docxPath)))
  let pages
  if (finalFormat === 'pdf') {
    const pdfPath = path.resolve(labDir, manifest.pdf?.path ?? '')
    const pdfExists = Boolean(manifest.pdf?.path) && isFile(pdfPath)
    if (!pdfExists) errors.push('The final PDF is missing. Rebuild the report (the DOCX is the source).')
    if (docxExists && pdfExists) {
      const docxBuffer = readBuffer(docxPath)
      const pdfBuffer = readBuffer(pdfPath)
      if (docxBuffer === undefined || sha256(docxBuffer) !== manifest.docx?.sha256) {
        errors.push('The DOCX changed after the report was built. Rebuild the report so the final output matches.')
      }
      if (pdfBuffer === undefined || sha256(pdfBuffer) !== manifest.pdf?.sha256) {
        errors.push('The PDF changed after it was produced. Rebuild it from the DOCX instead of editing it.')
      }
      if (errors.length === 0) {
        if (mtime(pdfPath) + 1000 < mtime(docxPath)) warnings.push('The PDF is older than the DOCX; rebuild to be safe.')
        pages = pdfPageCount(pdfPath)
        if (!Number.isFinite(pages) || pages < 1) errors.push('The PDF has no readable pages (conversion may have failed).')
        if (Number.isFinite(pages) && pages >= 1) {
          const text = pdfText(pdfPath)
          if (text !== undefined && text.trim() !== '') {
            const flat = flattenPdfText(text)
            const title = typeof expectedTitle === 'string' ? expectedTitle.trim() : ''
            if (title !== '' && !flat.includes(flattenPdfText(title))) {
              warnings.push('The PDF text does not show the report title (' + JSON.stringify(title) + '). The hash check still proves the PDF came from this DOCX; open the PDF and check the title block.')
            }
            const missing = expectedSections.filter(section => section.trim() !== '' && !flat.includes(flattenPdfText(section)))
            if (missing.length > 0) warnings.push('The PDF text does not show section(s): ' + missing.map(section => JSON.stringify(section)).join(', ') + '. The hash check still proves the PDF came from this DOCX; check those headings visually.')
          }
        }
      }
    }
  } else {
    if (docxExists) {
      const docxBuffer = readBuffer(docxPath)
      if (docxBuffer === undefined || sha256(docxBuffer) !== manifest.docx?.sha256) {
        errors.push('The DOCX changed after it was built. Run "pes-alc report build" again.')
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings, manifest, pages, finalFormat }
}

/** Backward-compatible name for callers that only care about PDF-final reports. */
export function verifyReportPdf(options) {
  return verifyReportOutput(options)
}
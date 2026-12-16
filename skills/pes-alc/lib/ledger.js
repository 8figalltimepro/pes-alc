/**
 * The requirements ledger: the closed-world contract for one assignment.
 *
 * Rule zero is "no quote, no requirement". Every entry carries a verbatim quote
 * from the instruction document, and the validator refuses a ledger whose quotes
 * do not appear in the extracted brief text. Generation may only produce what
 * the ledger lists, so unrequested sections, reports, and files are caught by
 * the gate instead of quietly shipped.
 */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { quoteContained, readBrief } from './brief.js'
import { isFile, readJson, tilde, writeJson, writeText } from './util.js'

/** Deliverable kinds the ledger understands. */
export const DELIVERABLE_KINDS = [
  'code',
  'run',
  'output',
  'screenshot',
  'figure',
  'table',
  'report',
  'answer',
  'submission',
  'manual',
  'other',
]

/** Exact id grammar for requirements. */
const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/

/** Thrown when a ledger cannot be accepted. */
export class LedgerError extends Error {
  constructor(message, details = []) {
    super(message)
    this.name = 'LedgerError'
    this.details = details
  }
}

/** Read the stored ledger, or `undefined`. */
export function readLedger(stateDir) {
  return readJson(path.join(stateDir, 'requirements.json'), undefined)
}

/** Section titles the brief names, or `null` when it names none. */
export function ledgerSections(ledger) {
  if (ledger?.report === null || ledger?.report === undefined) return null
  const sections = ledger.report.sections
  if (!Array.isArray(sections) || sections.length === 0) return null
  return sections.map(section => section.title)
}

/** Every quote-bearing entry in a ledger. */
function quoteEntries(ledger) {
  const entries = []
  for (const deliverable of ledger.deliverables ?? []) {
    entries.push({ where: `deliverables[${deliverable.id}]`, quote: deliverable.quote })
    for (const question of deliverable.questions ?? []) {
      entries.push({ where: `deliverables[${deliverable.id}].questions[${question.n}]`, quote: question.quote })
    }
  }
  for (const section of ledger.report?.sections ?? []) entries.push({ where: `report.sections[${section.title}]`, quote: section.quote })
  for (const limit of ledger.limits ?? []) entries.push({ where: `limits[${limit.kind}]`, quote: limit.quote })
  for (const exclusion of ledger.excluded ?? []) entries.push({ where: `excluded[${exclusion.quote.slice(0, 24)}]`, quote: exclusion.quote })
  return entries
}

/**
 * Validate a proposed ledger and normalize it.
 * @param ledger - the parsed ledger object.
 * @param options - `{ briefText, strictQuotes }`.
 * @returns the normalized ledger.
 */
export function validateLedger(ledger, options = {}) {
  const errors = []
  const warnings = []
  if (ledger === null || typeof ledger !== 'object' || Array.isArray(ledger)) {
    throw new LedgerError('The ledger must be a JSON object.')
  }
  const normalized = {
    version: 1,
    lab: text(ledger.lab) || 'Assignment',
    subject: text(ledger.subject) || text(ledger.course) || '',
    brief: {
      files: Array.isArray(ledger.brief?.files) ? ledger.brief.files.map(file => text(file)).filter(Boolean) : [],
      sha256: text(ledger.brief?.sha256) || '',
      safeSha256: text(ledger.brief?.safeSha256) || '',
      characters: Number.isFinite(ledger.brief?.characters) ? Number(ledger.brief.characters) : 0,
      extraction: text(ledger.brief?.extraction) || 'unknown',
    },
    report: null,
    deliverables: [],
    excluded: [],
    limits: [],
    unknowns: [],
  }

  const seen = new Set()
  const deliverables = Array.isArray(ledger.deliverables) ? ledger.deliverables : []
  if (deliverables.length === 0 && ledger.report === undefined) {
    errors.push('The ledger lists no deliverables. Add at least one entry, or remove the file and describe the task in the conversation.')
  }
  for (const [index, entry] of deliverables.entries()) {
    if (entry === null || typeof entry !== 'object') {
      errors.push(`deliverables[${index}] must be an object`)
      continue
    }
    const id = text(entry.id)
    if (!ID_PATTERN.test(id)) errors.push(`deliverables[${index}].id must match ${ID_PATTERN} (got "${id}")`)
    if (seen.has(id)) errors.push(`duplicate requirement id "${id}"`)
    seen.add(id)
    const kind = text(entry.kind)
    if (!DELIVERABLE_KINDS.includes(kind)) errors.push(`deliverables[${id}].kind must be one of ${DELIVERABLE_KINDS.join(', ')}`)
    const quote = text(entry.quote)
    if (quote === '') errors.push(`deliverables[${id}].quote is required: copy the brief words that ask for this`)
    if (quote.length > 600) warnings.push(`deliverables[${id}].quote is long (${quote.length} characters); keep the sentence that asks for the work`)
    const artifact = text(entry.artifact)
    if (artifact !== '') {
      const parts = artifactPaths(artifact)
      if (parts.length === 0) errors.push(`deliverables[${id}].artifact must be a file path`)
      if (parts.length > 1 && kind !== 'code') {
        errors.push(`deliverables[${id}].artifact lists ${parts.length} files, but comma-separated paths are only allowed for kind "code". Use one path for a ${kind} deliverable, or split it into one deliverable per file.`)
      }
      for (const part of parts) {
        const normalizedPath = part.replace(/\\/g, '/')
        if (normalizedPath.startsWith('/') || normalizedPath.includes('..')) {
          errors.push(`deliverables[${id}].artifact path "${part}" must be relative and inside the lab folder`)
        }
      }
    }
    const questions = Array.isArray(entry.questions)
      ? entry.questions.map((question, questionIndex) => {
        const n = Number(question?.n)
        if (!Number.isInteger(n) || n <= 0) errors.push(`deliverables[${id}].questions[${questionIndex}].n must be a positive integer`)
        const prompt = text(question?.prompt)
        if (prompt === '') errors.push(`deliverables[${id}].questions[${questionIndex}].prompt is required`)
        const questionQuote = text(question?.quote)
        if (questionQuote === '') errors.push(`deliverables[${id}].questions[${questionIndex}].quote is required`)
        return { n: Number.isInteger(n) ? n : questionIndex + 1, prompt, quote: questionQuote }
      })
      : []
    if (kind === 'answer' && questions.length === 0) {
      warnings.push(`deliverables[${id}] is an answer set but lists no questions; add the brief's numbered questions so the gate can check parity`)
    }
    normalized.deliverables.push({
      id,
      kind,
      description: text(entry.description) || quote.slice(0, 160),
      quote,
      source: text(entry.source) || 'brief',
      required: entry.required !== false,
      artifact: artifact.replace(/\\/g, '/'),
      format: text(entry.format),
      acceptance: text(entry.acceptance),
      naming: text(entry.naming),
      questions,
    })
  }

  if (ledger.report !== undefined && ledger.report !== null) {
    const report = typeof ledger.report === 'object' ? ledger.report : {}
    const sections = Array.isArray(report.sections)
      ? report.sections.map((section, index) => {
        const title = text(section?.title)
        const quote = text(section?.quote)
        if (title === '') errors.push(`report.sections[${index}].title must be a non-empty string`)
        if (quote === '') errors.push(`report.sections[${index}].quote is required: the brief words that name this section`)
        return { title, quote }
      })
      : []
    const deliverable = text(report.deliverable) || ''
    normalized.report = {
      required: report.required !== false,
      format: text(report.format) || 'docx',
      deliverable,
      title: text(report.title),
      sections,
    }
    if (sections.length === 0) {
      warnings.push('The brief names no report sections, so the report must be unsectioned: no Heading 1 sections may be added.')
    }
  }

  normalized.excluded = Array.isArray(ledger.excluded)
    ? ledger.excluded.map(entry => ({ quote: text(entry?.quote), rule: text(entry?.rule) || 'do not produce this' })).filter(entry => entry.quote !== '')
    : []
  normalized.limits = Array.isArray(ledger.limits)
    ? ledger.limits.map((limit) => {
      const kind = text(limit?.kind)
      const max = Number(limit?.max)
      const quote = text(limit?.quote)
      if (!['words', 'pages'].includes(kind)) errors.push(`limits.kind must be "words" or "pages" (got "${kind}")`)
      if (!Number.isFinite(max) || max <= 0) errors.push('limits.max must be a positive number')
      if (quote === '') errors.push('limits.quote is required')
      return { kind, max, quote }
    })
    : []
  normalized.unknowns = Array.isArray(ledger.unknowns)
    ? ledger.unknowns.map(entry => ({
      question: text(entry?.question),
      default: text(entry?.default) || text(entry?.default_taken) || '',
      status: text(entry?.status) || 'default_taken',
    })).filter(entry => entry.question !== '')
    : []

  // Quote containment is the anti-hallucination gate.
  const briefText = options.briefText ?? ''
  if (briefText.trim() === '') {
    if (options.strictQuotes !== false) {
      errors.push('No extracted brief text is stored. Run `pes-alc brief` on the instruction files first, so every requirement quote can be verified.')
    }
  } else {
    for (const entry of quoteEntries(normalized)) {
      if (entry.quote === '') continue
      if (!quoteContained(entry.quote, briefText)) {
        errors.push(`${entry.where}: quote is not in the extracted brief text: "${entry.quote.slice(0, 120)}${entry.quote.length > 120 ? '…' : ''}"`)
      }
    }
  }

  if (errors.length > 0) {
    throw new LedgerError(
      ['The ledger was rejected. Fix these items and write it again:', ...errors.map(error => `- ${error}`)].join('\n'),
      errors,
    )
  }
  return { ledger: normalized, warnings }
}

/** Render the human-auditable ledger review. */
export function renderLedgerReview(ledger) {
  const lines = [
    `# Requirements review: ${ledger.lab || 'Assignment'}`,
    '',
    'Every row below is a direct quote from the instruction document. Nothing that is not on this list may be produced.',
    '',
    '| id | kind | asked for | quote | expected artifact |',
    '|---|---|---|---|---|',
  ]
  for (const deliverable of ledger.deliverables) {
    lines.push(`| ${deliverable.id} | ${deliverable.kind} | ${escapeCell(deliverable.description)} | ${escapeCell(deliverable.quote)} | ${escapeCell(deliverable.artifact || '—')} |`)
  }
  if (ledger.report !== null) {
    lines.push('', '## Report structure', '')
    if (ledger.report.sections.length === 0) lines.push('The brief names no sections. The report will be one continuous piece of prose with no added section headings.')
    else {
      lines.push('| order | section | quote |', '|---|---|---|')
      ledger.report.sections.forEach((section, index) => lines.push(`| ${index + 1} | ${escapeCell(section.title)} | ${escapeCell(section.quote)} |`))
    }
  }
  if (ledger.excluded.length > 0) {
    lines.push('', '## Explicit exclusions', '')
    for (const exclusion of ledger.excluded) lines.push(`- ${escapeCell(exclusion.rule)} (${escapeCell(exclusion.quote)})`)
  }
  if (ledger.limits.length > 0) {
    lines.push('', '## Limits', '')
    for (const limit of ledger.limits) lines.push(`- ${limit.kind}: at most ${limit.max} (${escapeCell(limit.quote)})`)
  }
  if (ledger.unknowns.length > 0) {
    lines.push('', '## Ambiguities and the default taken', '')
    for (const unknown of ledger.unknowns) lines.push(`- ${escapeCell(unknown.question)} -> ${escapeCell(unknown.default || 'not decided')} (${unknown.status})`)
  }
  return `${lines.join('\n')}\n`
}

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

/**
 * Validate and store a ledger.
 * @param options - `{ stateDir, ledger, briefText, strictQuotes }`.
 * @returns `{ ledger, warnings, reviewFile, ledgerFile }`.
 */
export function writeLedger({ stateDir, ledger, briefText, strictQuotes = true }) {
  const { ledger: normalized, warnings } = validateLedger(ledger, { briefText, strictQuotes })
  const ledgerFile = path.join(stateDir, 'requirements.json')
  const reviewFile = path.join(stateDir, 'ledger-review.md')
  writeJson(ledgerFile, normalized)
  writeText(reviewFile, renderLedgerReview(normalized))
  return { ledger: normalized, warnings, reviewFile, ledgerFile }
}

/**
 * Split an artifact field into relative paths.
 *
 * One path is the norm. A `code` deliverable may list several files separated
 * by commas; every path is then checked, and the plan step rejects lists on any
 * other kind (a screenshot or submission is one file).
 */
export function artifactPaths(artifact) {
  return String(artifact ?? '')
    .split(',')
    .map(part => part.trim())
    .filter(part => part !== '')
}

/**
 * Per-deliverable progress for `pes-alc status`.
 * @param ledger - stored ledger.
 * @param options - `{ labDir, stateDir }`.
 */
export function deliverableStatus(ledger, options) {
  const labDir = options.labDir
  const rows = []
  for (const deliverable of ledger.deliverables) {
    const artifact = deliverable.artifact === '' ? undefined : deliverable.artifact
    let status = 'pending'
    let detail
    if (deliverable.kind === 'manual' || deliverable.kind === 'submission') {
      status = 'user-step'
      detail = 'listed for the user in manual_steps.md'
    } else if (deliverable.kind === 'run' || deliverable.kind === 'output') {
      const recordings = listEvidenceFiles(options.stateDir)
      if (recordings.length > 0) {
        status = 'recorded'
        detail = `.pes-alc/evidence (${recordings.length} recording${recordings.length === 1 ? '' : 's'})`
      } else {
        status = 'missing'
        detail = 'no recorded run output yet'
      }
    } else if (artifact !== undefined) {
      const parts = artifactPaths(artifact)
      if (parts.length > 1 && deliverable.kind !== 'code') {
        status = 'missing'
        detail = `artifact lists ${parts.length} files (${parts.join(', ')}), but comma-separated paths are only allowed for kind "code". Split this into one deliverable per file.`
      } else if (parts.length === 0) {
        status = 'pending'
        detail = 'artifact path is empty'
      } else {
        const files = parts.map(part => path.resolve(labDir, part.split(/[?#]/)[0]))
        const missing = files.filter(file => !isFile(file))
        if (missing.length === 0) {
          status = 'present'
          const relatives = files.map(file => {
            const relative = path.relative(labDir, file)
            return relative.startsWith('..') ? tilde(file) : relative
          })
          detail = parts.length === 1 ? relatives[0] : `${relatives.length} files: ${relatives.join(', ')}`
        } else {
          status = 'missing'
          const missingRelatives = missing.map(file => {
            const relative = path.relative(labDir, file)
            return relative.startsWith('..') ? tilde(file) : relative
          })
          detail = missing.length === parts.length
            ? `expected ${parts.join(', ')}`
            : `missing ${missingRelatives.join(', ')} (expected ${parts.join(', ')})`
        }
      }
    } else if (deliverable.kind === 'report' && ledger.report !== null) {
      const name = ledger.report.deliverable
      const docxPath = path.resolve(labDir, name)
      if (name !== '' && isFile(docxPath)) {
        status = 'present'
        const relative = path.relative(labDir, docxPath)
        detail = relative.startsWith('..') ? name : relative
      } else {
        status = 'missing'
        detail = 'no report document built yet'
      }
    } else {
      status = 'pending'
      detail = 'no artifact path recorded'
    }
    rows.push({ id: deliverable.id, kind: deliverable.kind, description: deliverable.description, status, detail })
  }
  return rows
}

/** Recorded run-output files in the lab state. */
function listEvidenceFiles(stateDir) {
  if (typeof stateDir !== 'string') return []
  try {
    return readdirSync(path.join(stateDir, 'evidence')).filter(name => name.endsWith('.txt'))
  } catch {
    return []
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export { readBrief }
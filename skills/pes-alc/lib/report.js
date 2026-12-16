/**
 * The report specification (`report.json`): normalization, section detection,
 * and the plain-text projection the gate checks.
 *
 * A report spec is the single source of truth for a DOCX deliverable. The
 * humanizer rewrites paragraphs inside it, the DOCX builder renders it, and the
 * gate compares it against the requirements ledger. Nothing else edits the
 * document.
 */
import { slug, wordCount } from './util.js'

/** Block types the builder understands. */
export const BLOCK_TYPES = ['title', 'identity', 'heading', 'paragraph', 'list', 'table', 'image', 'code', 'pagebreak']

/** Heading levels the builder understands. */
const HEADING_LEVELS = new Set([1, 2, 3])

/** Thrown when a spec cannot be built or checked. */
export class SpecError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SpecError'
  }
}

/**
 * Validate and normalize a report spec.
 * @param spec - the parsed `report.json` object.
 * @returns a normalized deep copy.
 */
export function normalizeSpec(spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new SpecError('report.json must be a JSON object')
  const blocks = spec.blocks
  if (!Array.isArray(blocks)) throw new SpecError('report.json needs a "blocks" array')
  const normalized = {
    version: 1,
    title: typeof spec.title === 'string' ? spec.title.trim() : '',
    identity: spec.identity === false ? false : true,
    documentType: spec.documentType === 'answers' ? 'answers' : 'report',
    blocks: blocks.map((block, index) => normalizeBlock(block, index)),
  }
  return normalized
}

/** Normalize one block, rejecting anything the builder cannot render. */
function normalizeBlock(block, index) {
  const where = `blocks[${index}]`
  if (block === null || typeof block !== 'object' || Array.isArray(block)) throw new SpecError(`${where} must be an object`)
  const type = String(block.type ?? '').trim()
  if (!BLOCK_TYPES.includes(type)) throw new SpecError(`${where}.type must be one of ${BLOCK_TYPES.join(', ')}`)
  switch (type) {
    case 'title': {
      const text = requireText(block.text, `${where}.text`)
      return { type, text }
    }
    case 'identity':
      return { type }
    case 'heading': {
      const text = requireText(block.text, `${where}.text`)
      const level = Number(block.level ?? 1)
      if (!HEADING_LEVELS.has(level)) throw new SpecError(`${where}.level must be 1, 2 or 3`)
      return { type, level, text }
    }
    case 'paragraph': {
      const text = requireText(block.text, `${where}.text`)
      return {
        type,
        text,
        ...(block.humanized === true ? { humanized: true } : {}),
        ...(typeof block.source === 'string' && block.source !== '' ? { source: block.source } : {}),
      }
    }
    case 'list': {
      const items = Array.isArray(block.items) ? block.items.map(item => requireText(item, `${where}.items[]`)) : null
      if (items === null || items.length === 0) throw new SpecError(`${where}.items must be a non-empty array of strings`)
      const ordered = block.ordered === true
      return { type, ordered, items, ...(block.humanized === true ? { humanized: true } : {}) }
    }
    case 'table': {
      const header = Array.isArray(block.header) ? block.header.map(cell => String(cell ?? '')) : []
      if (header.length === 0) throw new SpecError(`${where}.header must be a non-empty array`)
      const rows = Array.isArray(block.rows) ? block.rows : []
      const normalizedRows = rows.map((row, rowIndex) => {
        if (!Array.isArray(row) || row.length !== header.length) {
          throw new SpecError(`${where}.rows[${rowIndex}] must be an array of ${header.length} cells`)
        }
        return row.map(cell => String(cell ?? ''))
      })
      return {
        type,
        header,
        rows: normalizedRows,
        ...(Array.isArray(block.align) ? { align: block.align.map(value => (value === 'r' ? 'r' : 'l')) } : {}),
      }
    }
    case 'image': {
      const path = requireText(block.path, `${where}.path`)
      return {
        type,
        path,
        ...(Number.isFinite(block.width_cm) ? { width_cm: Number(block.width_cm) } : {}),
      }
    }
    case 'code': {
      const text = requireText(block.text, `${where}.text`)
      return { type, text, ...(optionalText(block.language) ? { language: optionalText(block.language) } : {}) }
    }
    case 'pagebreak':
      return { type }
    default:
      throw new SpecError(`${where}.type is not supported`)
  }
}

function requireText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new SpecError(`${field} must be a non-empty string`)
  return value.trim()
}

function optionalText(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Every heading in the spec, in order, as `{ level, text, blockIndex }`. */
export function specHeadings(spec) {
  const headings = []
  spec.blocks.forEach((block, blockIndex) => {
    if (block.type === 'heading') headings.push({ level: block.level, text: block.text, blockIndex })
  })
  return headings
}

/** The top-level heading titles in order (level 1), used for section equality. */
export function specSections(spec) {
  return specHeadings(spec).filter(heading => heading.level === 1).map(heading => heading.text)
}

/** The visible prose and structural text of the spec, for gates and audits. */
export function specPlainText(spec) {
  const parts = []
  if (spec.title !== '') parts.push(spec.title)
  for (const block of spec.blocks) {
    switch (block.type) {
      case 'title':
      case 'heading':
      case 'paragraph':
        parts.push(block.text)
        break
      case 'list':
        parts.push(...block.items)
        break
      case 'table': {
        parts.push(block.header.join(' '))
        for (const row of block.rows) parts.push(row.join(' '))
        break
      }
      case 'image':
        break
      case 'code':
        parts.push(block.text)
        break
      default:
        break
    }
  }
  return parts.join('\n')
}

/** Word count of all prose fields (paragraphs, list items, answers). */
export function specWordCount(spec) {
  let words = 0
  for (const block of spec.blocks) {
    if (block.type === 'paragraph') words += wordCount(block.text)
    else if (block.type === 'list') words += block.items.reduce((sum, item) => sum + wordCount(item), 0)
  }
  return words
}

/** Count of rendered images. */
export function specImageCount(spec) {
  return spec.blocks.filter(block => block.type === 'image').length
}

/** Count of rendered tables. */
export function specTableCount(spec) {
  return spec.blocks.filter(block => block.type === 'table').length
}

/** A stable id for a prose block (`h3-2` style), used in humanizer state. */
export function blockId(blockIndex, text) {
  return `${blockIndex}-${slug(text.slice(0, 24), 'text')}`
}

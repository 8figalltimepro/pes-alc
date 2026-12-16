/**
 * The prose pipeline: split report prose into section chunks, then accept each
 * chunk from one of two user-chosen methods:
 *
 *   manual - the user pastes the chunk into cleverhumanizer.ai and sends the
 *            Result text back (the handoff module stores and validates it);
 *   local  - the agent rewrites the chunk in the locked student voice.
 *
 * PES-ALC never calls the site itself. State lives in `.pes-alc/prose.json` so a
 * run can resume after an interruption and so the gate can prove what happened
 * to every prose chunk.
 */
import path from 'node:path'
import { lintLocalStyle } from './local-humanize.js'
import { applyChunkTypoNoise, noiseIsAcceptable, TYPO_NOISE_ENGINE, TYPO_STRENGTH_MAX, TYPO_STRENGTH_MIN, verifyChunkTypoNoise } from './typo-noise.js'
import {
  ensureDir, groupByWords, missingTokens, normalizeDashes, nowIso, numericTokens,
  readJson, sentences, sha256, stableStringify, wordCount, writeJson,
} from './util.js'

/** File that holds the prose pipeline state. */
export const PROSE_FILE = 'prose.json'

/** Minimum words the cleverhumanizer.ai page accepts in one manual paste. */
export const MIN_WORDS = 30

/** Maximum words the cleverhumanizer.ai page accepts in one manual paste. */
export const MAX_WORDS = 3000

/** Target words per chunk. Below 500 by design. */
export const DEFAULT_CHUNK_WORDS = 450

/** Heading words the humanizer sometimes adds to short inputs. */
const HEADING_WORDS = /^(introduction|method|methods|methodology|results?|discussion|conclusions?|overview|analysis|background|purpose|objectives?|aim|summary|findings|procedure|experiment|observations?|theory|implementation|setup|tools?)$/i

/** Bracketed media placeholders a rewriter can emit; they are never real prose. */
const MEDIA_TOKEN = /\[(?:PICTURE|IMAGE|PHOTO|FIGURE|GRAPH|CHART|DIAGRAM|TABLE|ILLUSTRATION|SCREENSHOT|CODE)\]/gi

/** Apply one safe, fresh type-noise pass to an accepted job and attach its provenance. */
function applyAcceptedTypeNoise(job, cleanText, mode = 'manual') {
  const clean = String(cleanText ?? '')
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const candidate = applyChunkTypoNoise(clean)
    if (!noiseIsAcceptable(clean, candidate.result, mode)) continue
    job.cleanResult = clean
    job.result = candidate.result
    job.typeNoise = candidate.noise
    return job
  }
  throw new Error('Could not generate a safe inject-typo pass for this chunk. Retry the rewrite and check it for banned words.')
}

/** True when an accepted job has reproducible type-noise provenance for its final result. */
export function hasValidTypeNoise(job) {
  if (job === null || typeof job !== 'object') return false
  return verifyChunkTypoNoise(job.cleanResult, job.result, job.typeNoise)
}

/** Read the prose state, or `undefined`. */
export function readProseState(stateDir) {
  return readJson(path.join(stateDir, PROSE_FILE), undefined)
}

/** Write the prose state. */
export function writeProseState(stateDir, state) {
  return writeJson(path.join(stateDir, PROSE_FILE), state)
}

/** Clamp the chunk size to a value the site accepts and the requirement endorses. */
export function clampChunkWords(value) {
  const words = Number.isFinite(value) ? Math.floor(value) : DEFAULT_CHUNK_WORDS
  return Math.min(499, Math.max(60, words))
}

/**
 * Split one report spec into humanizer jobs, preserving block order and section
 * names. Only paragraphs and list items are prose; headings, tables,
 * images and code are structural and never sent.
 * @param spec - normalized report spec.
 * @param options - `{ chunkWords, ordered }`.
 * @returns `{ jobs, specHash, sections }`.
 */
export function planJobs(spec, options = {}) {
  const chunkWords = clampChunkWords(options.chunkWords)
  const jobs = []
  const sections = []
  let section = 'Body'
  let pending = []

  const pushJob = (units) => {
    if (units.length === 0) return
    const source = units.map(unit => unit.text).join('\n\n')
    const kinds = new Set(units.map(unit => unit.kind))
    jobs.push({
      id: `j${jobs.length + 1}`,
      section,
      kind: kinds.size === 1 ? [...kinds][0] : 'paragraph',
      ordered: units[0].ordered === true,
      units: units.map(unit => ({ kind: unit.kind, blockIndex: unit.blockIndex, itemCount: unit.itemCount ?? null })),
      blockIndexes: [...new Set(units.map(unit => unit.blockIndex))],
      source,
      words: wordCount(source),
      status: 'pending',
    })
  }

  /** Flush the accumulated prose run into as many chunk-sized jobs as needed. */
  const flushRun = () => {
    const run = pending
    pending = []
    let batch = []
    let words = 0
    for (const unit of run) {
      if (words > 0 && words + unit.words > chunkWords) {
        pushJob(batch)
        batch = []
        words = 0
      }
      batch.push(unit)
      words += unit.words
    }
    pushJob(batch)
  }

  for (const block of spec.blocks) {
    if (block.type === 'heading') {
      flushRun()
      section = block.text
      if (!sections.includes(section)) sections.push(section)
      continue
    }
    if (block.type === 'paragraph') {
      if (block.humanized === true) {
        flushRun()
        continue
      }
      const words = wordCount(block.text)
      if (words <= chunkWords) {
        pending.push({ kind: 'paragraph', blockIndex: spec.blocks.indexOf(block), text: block.text, words })
        continue
      }
      flushRun()
      for (const part of groupByWords(block.text, chunkWords)) {
        pushJob([{ kind: 'paragraph', blockIndex: spec.blocks.indexOf(block), text: part, words: wordCount(part) }])
      }
      continue
    }
    if (block.type === 'list') {
      if (block.humanized === true) {
        flushRun()
        continue
      }
      const items = block.items.map(item => String(item).trim()).filter(item => item !== '')
      const total = items.reduce((sum, item) => sum + wordCount(item), 0)
      if (total <= chunkWords) {
        pending.push({
          kind: 'list',
          blockIndex: spec.blocks.indexOf(block),
          text: items.join('\n\n'),
          itemCount: items.length,
          ordered: block.ordered === true,
          words: total,
        })
        continue
      }
      flushRun()
      let batchItems = []
      let batchWords = 0
      for (const item of items) {
        const words = wordCount(item)
        if (batchWords > 0 && batchWords + words > chunkWords) {
          pushJob([{
            kind: 'list',
            blockIndex: spec.blocks.indexOf(block),
            text: batchItems.join('\n\n'),
            itemCount: batchItems.length,
            ordered: block.ordered === true,
            words: batchWords,
          }])
          batchItems = []
          batchWords = 0
        }
        batchItems.push(item)
        batchWords += words
      }
      if (batchItems.length > 0) {
        pushJob([{
          kind: 'list',
          blockIndex: spec.blocks.indexOf(block),
          text: batchItems.join('\n\n'),
          itemCount: batchItems.length,
          ordered: block.ordered === true,
          words: batchWords,
        }])
      }
      continue
    }
    flushRun()
  }
  flushRun()

  return {
    jobs,
    specHash: sha256(stableStringify(spec.blocks)),
    sections,
  }
}

/**
 * Create or refresh `.pes-alc/prose.json`, keeping already-humanized chunks.
 * @returns `{ state, summary, prepared, reused }`.
 */
export function prepareProse({ stateDir, spec, options = {} }) {
  ensureDir(stateDir)
  const chunkWords = clampChunkWords(options.chunkWords)
  const method = options.method === 'local' ? 'local' : options.method === 'manual' ? 'manual' : undefined
  const previous = readProseState(stateDir)
  const workingBlocks = spec.blocks.map(block => ({ ...block }))
  let preservedAccepted = []
  if (previous !== undefined && (previous.jobs ?? []).some(job => ['humanized', 'cached', 'local_humanized'].includes(job.status) && typeof job.result === 'string')) {
    // An already-applied report can be recognised by its accepted job outputs
    // appearing verbatim in report.json. This works for old paragraph and list
    // reports (before list blocks carried a humanized flag) and for reports
    // that have new pending blocks after the applied ones. Re-anchor those jobs
    // and let planJobs skip their covered blocks.
    const probe = JSON.parse(JSON.stringify(previous))
    if (reconcileAppliedProse(probe, spec)) {
      preservedAccepted = probe.jobs.filter(job => ['humanized', 'cached', 'local_humanized'].includes(job.status) && typeof job.result === 'string')
      for (const job of preservedAccepted) {
        for (const index of job.blockIndexes ?? []) {
          const block = workingBlocks[index]
          if (block !== undefined && (block.type === 'paragraph' || block.type === 'list')) block.humanized = true
        }
      }
    }
  }
  const plan = planJobs({ ...spec, blocks: workingBlocks }, { chunkWords })
  const actualSpecHash = sha256(stableStringify(spec.blocks))
  const kept = new Map()
  if (previous !== undefined) {
    for (const job of previous.jobs ?? []) {
      if (job !== null && typeof job === 'object' && typeof job.sourceHash === 'string') kept.set(job.sourceHash, job)
    }
  }
  let reused = 0
  const plannedJobs = plan.jobs.map((job) => {
    const sourceHash = sha256(job.source)
    const old = kept.get(sourceHash)
    if (old !== undefined && ['humanized', 'cached', 'local_humanized'].includes(old.status) && typeof old.result === 'string') {
      reused += 1
      const reusedJob = {
        ...job,
        sourceHash,
        status: old.status,
        result: old.result,
        at: old.at,
        remainingWords: old.remainingWords,
        attempts: old.attempts ?? 1,
        validation: old.validation,
        ...(old.engine !== undefined ? { engine: old.engine } : {}),
        ...(old.via !== undefined ? { via: old.via } : {}),
        ...(old.manual === true ? { manual: true } : {}),
        ...(old.note !== undefined ? { note: old.note } : {}),
        ...(old.style !== undefined ? { style: old.style } : {}),
      }
      if (hasValidTypeNoise(old)) {
        reusedJob.cleanResult = old.cleanResult
        reusedJob.typeNoise = old.typeNoise
      } else {
        // Legacy accepted chunks (or stale noise metadata) get their one type-noise
        // pass when first reused, exactly like a newly accepted rewrite.
        applyAcceptedTypeNoise(reusedJob, typeof old.cleanResult === 'string' ? old.cleanResult : old.result, old.status === 'local_humanized' ? 'local' : 'manual')
      }
      return reusedJob
    }
    return { ...job, sourceHash, attempts: 0 }
  })
  const preservedJobs = preservedAccepted.map(job => {
    reused += 1
    if (!hasValidTypeNoise(job)) {
      applyAcceptedTypeNoise(job, typeof job.cleanResult === 'string' ? job.cleanResult : job.result, job.status === 'local_humanized' ? 'local' : 'manual')
    }
    return job
  })
  // Preserved applied jobs keep their historical IDs. Number every newly
  // planned pending job above the highest preserved ID so a new chunk can
  // never collide with old accepted provenance or make submitProse target an
  // already-applied job.
  const usedIds = new Set(preservedJobs.map(job => job.id))
  let nextIdNumber = 1
  for (const id of usedIds) {
    const match = /^j(\d+)$/.exec(String(id ?? ''))
    if (match !== null) nextIdNumber = Math.max(nextIdNumber, Number(match[1]) + 1)
  }
  for (const job of plannedJobs) {
    while (usedIds.has(`j${nextIdNumber}`)) nextIdNumber += 1
    job.id = `j${nextIdNumber}`
    usedIds.add(job.id)
    nextIdNumber += 1
  }
  const jobs = [...preservedJobs, ...plannedJobs].sort((a, b) => (a.blockIndexes?.[0] ?? 0) - (b.blockIndexes?.[0] ?? 0))
  const effectiveMethod = method ?? previous?.humanizer?.method
  // The manual paste has a 30-word minimum, so very short chunks are recorded
  // as short sections now instead of blocking the flow later. Local rewriting
  // has no such minimum and can handle them.
  if (effectiveMethod === 'manual') {
    for (const job of jobs) {
      if (job.status === 'pending' && job.words < MIN_WORDS) {
        job.status = 'skipped_short'
        job.note = `under the manual paste minimum of ${MIN_WORDS} words; kept as written`
        job.at = nowIso()
      }
    }
  }
  const humanizer = {
    // Keep the recorded method, the user's local choice, handoff provenance,
    // and legacy data across a re-prepare.
    ...(previous?.humanizer ?? {}),
    ...(method === undefined ? {} : { method }),
    chunkWords,
  }
  if (effectiveMethod === 'local' && humanizer.localFallback === undefined) {
    humanizer.localFallback = { at: nowIso(), reason: 'the user chose local rewriting at setup', requestedBy: 'user' }
  }
  if (effectiveMethod === 'manual' && !jobs.some(job => job.status === 'local_humanized')) {
    delete humanizer.localFallback
  }
  const state = {
    version: 1,
    createdAt: previous?.createdAt ?? nowIso(),
    updatedAt: nowIso(),
    specHash: actualSpecHash,
    humanizer,
    jobs,
  }
  writeProseState(stateDir, state)
  return { state, summary: summarise(state), prepared: jobs.filter(job => job.status === 'pending').length, reused }
}

/** Status counts for a prose state. */
export function summarise(state) {
  const counts = { total: 0, pending: 0, humanized: 0, local_humanized: 0, manual: 0, cached: 0, fallback: 0, skipped_short: 0, challenge: 0, failed: 0, split: 0 }
  let words = 0
  for (const job of state?.jobs ?? []) {
    counts.total += 1
    if (counts[job.status] !== undefined) counts[job.status] += 1
    if (job.via === 'user-paste' && ['humanized', 'cached'].includes(job.status)) counts.manual += 1
    words += job.words
  }
  return { ...counts, words, done: counts.humanized + counts.local_humanized + counts.cached }
}

/**
 * Remove heading-only lines the humanizer injects into a short input, collapse
 * blank runs, and normalise punctuation the gate forbids.
 */
export function cleanHumanizedText(source, result) {
  const sourceLines = new Set(String(source).split('\n').map(line => line.trim().toLowerCase()).filter(Boolean))
  const kept = []
  for (const raw of String(result ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.replace(/^\s*#{1,6}\s+/, '').trimEnd()
    const trimmed = line.trim()
    const words = wordCount(trimmed)
    const looksLikeHeading = words > 0 && words <= 5 && !/[.!?,;:]$/.test(trimmed) && HEADING_WORDS.test(trimmed.replace(/:$/, ''))
    if (looksLikeHeading && !sourceLines.has(trimmed.toLowerCase())) continue
    if (trimmed !== '' && MEDIA_TOKEN.test(trimmed) && trimmed.replace(MEDIA_TOKEN, '').trim() === '') continue
    kept.push(line)
  }
  return normalizeDashes(kept.join('\n').replace(MEDIA_TOKEN, ' ').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Check that a humanized result is safe to substitute for the source.
 * @returns `{ ok, errors, warnings, ratio, sourceWords, resultWords }`.
 */
export function validateHumanized(source, result) {
  const errors = []
  const warnings = []
  const sourceText = String(source ?? '')
  const resultText = String(result ?? '').trim()
  if (resultText === '') errors.push('the humanizer returned no text')
  const sourceWords = wordCount(sourceText)
  const resultWords = wordCount(resultText)
  const ratio = sourceWords === 0 ? 0 : resultWords / sourceWords
  if (resultText !== '') {
    if (ratio < 0.55) errors.push(`the result is much shorter than the source (${sourceWords} -> ${resultWords} words)`)
    if (ratio > 1.35) errors.push(`the result is much longer than the source (${sourceWords} -> ${resultWords} words)`)
    const lost = missingTokens(numericTokens(sourceText), numericTokens(resultText))
    if (lost.length > 0) errors.push(`numbers changed or lost: ${[...new Set(lost)].join(', ')}`)
    const added = missingTokens(numericTokens(resultText), numericTokens(sourceText))
    if (added.length > 0) warnings.push(`new numbers appeared: ${[...new Set(added)].join(', ')}`)
    if (/\u2014|\u2013/.test(resultText)) warnings.push('the result contains a dash character that will be normalised')
    if (/^(as an ai|as a language model|i cannot|i can't)/i.test(resultText)) errors.push('the result contains a refusal or assistant voice')
    if (/#{1,6}\s/.test(resultText)) warnings.push('the result contains markdown heading marks')
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    ratio: Math.round(ratio * 100) / 100,
    sourceWords,
    resultWords,
  }
}

/** Expand one humanized job into replacement blocks. */
export function resultBlocks(job) {
  const paragraphs = String(job.result)
    .split(/\n{2,}/)
    .map(paragraph => paragraph.trim())
    .filter(paragraph => paragraph !== '')
  if (job.kind === 'list') {
    const expected = job.units.reduce((sum, unit) => sum + (unit.itemCount ?? 0), 0)
    if (paragraphs.length === expected) return [{ type: 'list', ordered: job.ordered === true, items: paragraphs, humanized: true }]
    const lines = String(job.result).split('\n').map(line => line.trim()).filter(Boolean)
    if (lines.length === expected) return [{ type: 'list', ordered: job.ordered === true, items: lines, humanized: true }]
    return [{ type: 'paragraph', text: paragraphs.join('\n\n'), humanized: true }]
  }
  return paragraphs.map(text => ({ type: 'paragraph', text, humanized: true }))
}

function sameResultBlock(block, expected) {
  if (block === null || block === undefined || block.type !== expected.type) return false
  if (expected.type === 'paragraph') return String(block.text) === String(expected.text)
  if (expected.type === 'list') {
    return block.ordered === expected.ordered && Array.isArray(block.items) && Array.isArray(expected.items) &&
      block.items.length === expected.items.length && block.items.every((item, index) => String(item) === String(expected.items[index]))
  }
  return false
}

/**
 * Recognise a report that was already applied by an older PES-ALC (so its
 * report.json no longer matches the pre-apply specHash) and re-anchor the
 * accepted jobs to their current humanized blocks. This lets apply migrate
 * legacy accepted chunks to type-noise provenance without asking the user to
 * re-humanize prose that is already delivered.
 */
function reconcileAppliedProse(state, spec) {
  const accepted = state.jobs.filter(job => ['humanized', 'local_humanized', 'cached'].includes(job.status) && typeof job.result === 'string')
  if (accepted.length === 0) return false
  const ordered = [...accepted].sort((a, b) => (a.blockIndexes?.[0] ?? Number.MAX_SAFE_INTEGER) - (b.blockIndexes?.[0] ?? Number.MAX_SAFE_INTEGER))
  const claimed = new Set()
  let cursor = 0
  for (const job of ordered) {
    if (!Array.isArray(job.blockIndexes) || job.blockIndexes.length === 0) return false
    const expected = resultBlocks(job)
    let found = -1
    for (let start = cursor; start + expected.length <= spec.blocks.length; start += 1) {
      if (expected.every((block, offset) => sameResultBlock(spec.blocks[start + offset], block))) { found = start; break }
    }
    if (found < 0) return false
    job.blockIndexes = expected.map((_, offset) => found + offset)
    for (let offset = 0; offset < expected.length; offset += 1) claimed.add(found + offset)
    cursor = found + expected.length
  }
  for (let index = 0; index < spec.blocks.length; index += 1) {
    if (spec.blocks[index].type === 'paragraph' && spec.blocks[index].humanized === true && !claimed.has(index)) return false
  }
  return true
}

function reconcileAppliedReport(state, spec, reportFile) {
  const stored = readJson(reportFile, undefined)
  const appliedAt = spec.humanizer?.appliedAt ?? stored?.humanizer?.appliedAt
  if (typeof appliedAt !== 'string') return false
  if (!reconcileAppliedProse(state, spec)) return false
  state.specHash = sha256(stableStringify(spec.blocks))
  return true
}

/**
 * Write accepted results back into `report.json`, rebuilding paragraph and list
 * blocks in place. Results that fell back keep their drafted text.
 */
export function applyProse({ stateDir, reportFile, spec }) {
  const state = readProseState(stateDir)
  if (state === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  if (state.specHash !== sha256(stableStringify(spec.blocks))) {
    if (!reconcileAppliedReport(state, spec, reportFile)) {
      throw new Error('report.json changed since prose prepare. Run `pes-alc prose prepare` again, then apply.')
    }
    writeProseState(stateDir, state)
  }
  const accepted = state.jobs.filter(job => ['humanized', 'local_humanized', 'cached'].includes(job.status) && typeof job.result === 'string')
  let migratedNoise = 0
  for (const job of accepted) {
    if (hasValidTypeNoise(job)) continue
    // Legacy accepted state (or missing/stale metadata) gets one safe pass before
    // apply, so every accepted chunk delivered to the report has reproducible noise.
    applyAcceptedTypeNoise(job, typeof job.cleanResult === 'string' ? job.cleanResult : job.result, job.status === 'local_humanized' ? 'local' : 'manual')
    migratedNoise += 1
  }
  if (migratedNoise > 0) writeProseState(stateDir, state)
  const noisedJobs = accepted.filter(job => hasValidTypeNoise(job))
  const typeNoiseSummary = {
    generator: TYPO_NOISE_ENGINE,
    version: noisedJobs[0]?.typeNoise?.version,
    range: { min: TYPO_STRENGTH_MIN, max: TYPO_STRENGTH_MAX },
    chunks: noisedJobs.length,
    skipped: accepted.length - noisedJobs.length,
  }
  const replacements = new Map()
  for (const job of accepted) {
    const first = job.blockIndexes[0]
    if (!replacements.has(first)) replacements.set(first, { remove: new Set(), blocks: [] })
    const entry = replacements.get(first)
    for (const index of job.blockIndexes) entry.remove.add(index)
    entry.blocks.push(...resultBlocks(job))
  }
  const owned = new Set()
  for (const entry of replacements.values()) for (const index of entry.remove) owned.add(index)

  const rebuilt = []
  for (let index = 0; index < spec.blocks.length; index += 1) {
    const replacement = replacements.get(index)
    if (replacement !== undefined) {
      rebuilt.push(...replacement.blocks)
      continue
    }
    if (owned.has(index)) continue
    rebuilt.push(spec.blocks[index])
  }

  const localChunks = accepted.filter(job => job.status === 'local_humanized').length
  const manualChunks = accepted.filter(job => job.via === 'user-paste').length
  const apiChunks = accepted.length - localChunks - manualChunks
  const engines = []
  if (apiChunks + manualChunks > 0) engines.push('cleverhumanizer.ai')
  if (localChunks > 0) engines.push('local')
  const engine = engines.length > 1 ? `mixed (${engines.join(' + ')})` : (engines[0] ?? 'cleverhumanizer.ai')
  const next = {
    ...spec,
    blocks: rebuilt,
    humanizer: {
      engine,
      style: state.humanizer?.style ?? 'casual',
      appliedAt: nowIso(),
      apiChunks,
      manualChunks,
      localChunks,
      typeNoise: typeNoiseSummary,
      ...(state.humanizer?.siteUnavailable !== undefined ? { siteUnavailable: state.humanizer.siteUnavailable } : {}),
      ...(state.humanizer?.localFallback !== undefined ? { localFallback: state.humanizer.localFallback } : {}),
      jobs: state.jobs.map(job => ({
        id: job.id,
        section: job.section,
        status: job.status,
        words: job.words,
        engine: job.engine,
        ...(job.via === 'user-paste' ? { via: job.via } : {}),
        ...(job.typeNoise !== undefined ? { typeNoise: job.typeNoise } : {}),
      })),
    },
  }
  writeJson(reportFile, next)
  writeJson(path.join(stateDir, 'prose-applied.json'), {
    appliedAt: next.humanizer.appliedAt,
    accepted: accepted.length,
    apiChunks,
    manualChunks,
    localChunks,
    typeNoise: typeNoiseSummary,
    fallbacks: state.jobs.filter(job => job.status === 'fallback').map(job => ({ id: job.id, section: job.section, error: job.error })),
    skippedShort: state.jobs.filter(job => job.status === 'skipped_short').map(job => ({ id: job.id, words: job.words })),
  })
  return { report: next, summary: summarise(state), accepted: accepted.length, manualChunks, localChunks, noiseChunks: noisedJobs.length, typeNoise: typeNoiseSummary }
}

/**
 * Undo humanized chunks: restore their drafted text and mark them pending, so
 * they can be humanized again when a rewrite introduced wording the gate
 * rejects. Without ids, every humanized chunk is reverted.
 * @returns `{ reverted, ids, summary }`.
 */
export function revertProse({ stateDir, reportFile, spec, ids }) {
  const state = readProseState(stateDir)
  if (state === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  const list = Array.isArray(ids) ? ids : typeof ids === 'string' && ids.trim() !== '' ? ids.split(',') : []
  const wanted = list.length > 0 ? list.map(value => String(value).trim()).filter(Boolean) : undefined
  const targets = state.jobs.filter(job => (wanted !== undefined ? wanted.includes(job.id) : ['humanized', 'cached'].includes(job.status)))
  if (targets.length === 0) throw new Error('No humanized chunk matches. Pass ids from prose action "status", or prepare and handle the prose with your chosen method.')
  const blocks = spec.blocks.map(block => ({ ...block }))
  for (const job of targets) {
    if (job.units.length === 1) {
      const unit = job.units[0]
      const block = blocks[unit.blockIndex]
      if (block !== undefined && unit.kind === 'paragraph') {
        blocks[unit.blockIndex] = { type: 'paragraph', text: job.source }
      } else if (block !== undefined && unit.kind === 'list') {
        blocks[unit.blockIndex] = { type: 'list', ordered: job.ordered === true, items: job.source.split(/\n{2,}/) }
      }
    } else {
      // A chunk that merged several paragraphs cannot be split back reliably;
      // restore it as one paragraph of the original chunk text.
      const first = job.units[0]
      if (first !== undefined && blocks[first.blockIndex] !== undefined && first.kind === 'paragraph') {
        blocks[first.blockIndex] = { type: 'paragraph', text: job.source }
        for (const unit of job.units.slice(1)) blocks[unit.blockIndex] = undefined
      }
    }
    job.status = 'pending'
    delete job.result
    delete job.validation
    delete job.error
    delete job.engine
    delete job.via
    delete job.manual
    delete job.style
    delete job.cleanResult
    delete job.typeNoise
    job.at = nowIso()
  }
  const rebuilt = blocks.filter(block => block !== undefined)
  writeJson(reportFile, { ...spec, blocks: rebuilt })
  writeProseState(stateDir, state)
  return { reverted: targets.length, ids: targets.map(job => job.id), summary: summarise(state) }
}

/**
 * Whether the local rewrite path is allowed. It opens after a recorded site
 * outage, or after the user stops a manual handoff and explicitly chooses a
 * local rewrite. It is never a shortcut while the site is still usable.
 */
export function localRewriteAllowed(state) {
  return state?.humanizer?.siteUnavailable !== undefined || state?.humanizer?.localFallback !== undefined
}

/**
 * Record that the user chose a local rewrite while the site is still usable.
 * This is the explicit user decision the gate needs; the agent cannot grant it
 * to itself.
 */
export function allowLocalRewrite({ stateDir, reason, confirmedBy }) {
  if (confirmedBy !== 'user') {
    throw new Error('Only the user can choose a local rewrite while cleverhumanizer.ai is still usable. Ask them first, then call `pes-alc prose local --confirmed-by user`.')
  }
  const state = readProseState(stateDir)
  if (state === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  state.humanizer = {
    ...(state.humanizer ?? {}),
    localFallback: {
      at: nowIso(),
      reason: typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : 'the user asked for a local rewrite instead of the site',
      requestedBy: 'user',
    },
  }
  writeProseState(stateDir, state)
  return { allowed: true, localFallback: state.humanizer.localFallback }
}

/**
 * Store a result produced outside the site's automatic requests.
 *
 * `mode: "local"` is the give-up path: the agent rewrites the chunk in the
 * locked engineering-student voice and this validates both the facts and the
 * voice. `via: "user-paste"` is the manual handoff path: the user took the chunk
 * through cleverhumanizer.ai themselves and pasted the Result text back.
 *
 * `keepPendingOnFailure` keeps a chunk pending after a bad paste so the user can
 * simply try the same chunk again instead of being pushed to a fallback.
 */
export function submitProse({ stateDir, id, text, mode = 'manual', via, keepPendingOnFailure = false, confirmedBy }) {
  const state = readProseState(stateDir)
  if (state === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  const job = state.jobs.find(candidate => candidate.id === id)
  if (job === undefined) throw new Error(`No prose job with id ${id}. Pending ids: ${state.jobs.filter(candidate => candidate.status === 'pending').map(candidate => candidate.id).join(', ') || 'none'}.`)
  if (mode === 'local' && !localRewriteAllowed(state)) {
    throw new Error('Local rewriting needs the user\'s chosen method. Ask them whether to switch to local rewriting, then call `pes-alc prose local --confirmed-by user` (or choose local at setup).')
  }
  if (mode === 'local' && state.humanizer?.localFallback === undefined) {
    throw new Error('Local rewriting needs the user\'s choice recorded first. Ask the user whether to paste the chunks manually or rewrite them locally, then call `pes-alc prose local --confirmed-by user` if they choose local.')
  }
  if (via === 'user-paste' && state.humanizer?.handoff?.requestedBy !== 'user') {
    throw new Error('User-pasted results are only accepted through `pes-alc prose handoff --mode receive`, after the user confirmed they want to paste chunks.')
  }
  const cleaned = cleanHumanizedText(job.source, text)
  const verdict = validateHumanized(job.source, cleaned)
  const style = mode === 'local' ? lintLocalStyle(cleaned) : undefined
  if (mode === 'local' || via === 'user-paste') {
    // A rewrite that is just the drafted text copied over is not a rewrite.
    // Compare sentence by sentence so punctuation-only edits fail too.
    const compact = value => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/[\u2018\u2019\u201c\u201d]/g, '"').trim()
    const sourceSentences = sentences(job.source).map(compact)
    const resultSentences = sentences(cleaned).map(compact)
    const unchanged = compact(cleaned) === compact(job.source)
      || (sourceSentences.length > 0 && sourceSentences.length === resultSentences.length && sourceSentences.every((sentence, index) => sentence === resultSentences[index]))
    if (unchanged) {
      verdict.errors.push(via === 'user-paste'
        ? 'the pasted text is identical to the chunk; paste the site\'s Result text, not the original'
        : 'the local rewrite is identical to the drafted text; rewrite it in the locked voice instead of copying it')
    }
  }
  if (style !== undefined) {
    verdict.errors.push(...style.errors)
    verdict.warnings.push(...style.warnings)
    verdict.style = style
  }
  verdict.ok = verdict.errors.length === 0
  job.attempts = (job.attempts ?? 0) + 1
  job.at = nowIso()
  job.validation = verdict
  delete job.cleanResult
  delete job.typeNoise
  if (verdict.ok) {
    applyAcceptedTypeNoise(job, cleaned, mode === 'local' ? 'local' : 'manual')
    job.status = mode === 'local' ? 'local_humanized' : 'humanized'
    job.engine = mode === 'local'
      ? 'agent-local'
      : via === 'user-paste' ? 'cleverhumanizer.ai (user paste)' : 'cleverhumanizer.ai'
    if (via === 'user-paste') {
      job.via = 'user-paste'
      job.manual = true
      job.confirmedBy = confirmedBy ?? 'user'
      job.pastedAt = nowIso()
      job.note = 'humanized on cleverhumanizer.ai and pasted back by the user'
    } else if (mode === 'local') {
      job.note = state.humanizer?.siteUnavailable !== undefined
        ? 'rewritten locally because cleverhumanizer.ai was unavailable'
        : 'rewritten locally after the user chose that over the manual paste'
    }
    job.style = style
    job.error = undefined
    delete job.localValidationFailures
  } else if (mode === 'local') {
    job.status = 'pending'
    job.error = verdict.errors.join('; ')
    job.style = style
    job.localValidationFailures = (job.localValidationFailures ?? 0) + 1
  } else if (keepPendingOnFailure) {
    job.status = 'pending'
    job.error = verdict.errors.join('; ')
    job.handoffFailures = (job.handoffFailures ?? 0) + 1
    job.lastPasteAt = nowIso()
  } else {
    job.status = 'fallback'
    job.error = verdict.errors.join('; ')
  }
  writeProseState(stateDir, state)
  return { job, verdict, summary: summarise(state) }
}

/** Submit several locally rewritten chunks in one call. */
export function submitProseBatch({ stateDir, items, mode = 'local' }) {
  if (!Array.isArray(items) || items.length === 0) throw new Error('Submit needs a non-empty items array of {id, text}.')
  const results = []
  let state
  for (const item of items) {
    const result = submitProse({ stateDir, id: String(item.id), text: String(item.text ?? ''), mode })
    results.push(result)
    state = result.summary
  }
  return { results, summary: state }
}

/** Chunks still waiting, as texts for local rewriting. */
export function pendingChunks(stateDir, { limit = 40, maxWords = 6000 } = {}) {
  const state = readProseState(stateDir)
  if (state === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  const queue = state.jobs.filter(job => ['pending', 'failed', 'challenge', 'fallback'].includes(job.status))
  const selected = []
  let words = 0
  for (const job of queue) {
    if (selected.length >= limit) break
    if (words + job.words > maxWords && selected.length > 0) break
    selected.push({ id: job.id, section: job.section, words: job.words, source: job.source })
    words += job.words
  }
  return { chunks: selected, remaining: Math.max(0, queue.length - selected.length), siteUnavailable: state.humanizer?.siteUnavailable, summary: summarise(state) }
}

/**
 * Manual copy-paste handoff for the humanizer.
 *
 * When the user wants to use the manual cleverhumanizer.ai paste path (or
 * the site's own rewrite for a chunk), the user can paste the chunk into the
 * site themselves and paste the "Result text" back. That is the best-quality
 * path and it is completely manual, so this module makes it small:
 *
 *   open    -> one chunk (by default) with copy-ready text and reply instructions
 *   receive -> parse the user's reply, validate it, store it, offer the next chunk
 *
 * The state lives in `.pes-alc/handoff.json` so a round survives an interruption and
 * so the report can record which chunks were humanized by the user.
 */
import path from 'node:path'
import { MIN_WORDS, readProseState, submitProse, summarise } from './prose.js'
import {
  ensureDir, nowIso, readJson, sha256, writeJson, writeText,
} from './util.js'

/** File that holds the handoff rounds. */
export const HANDOFF_FILE = 'handoff.json'

/** Directory that holds the round packs the user can open. */
export const HANDOFF_DIR = 'handoff'

/** Chunk statuses a manual round may cover. `fallback` chunks are included so a
 * site rewrite can rescue a chunk that failed validation. */
const HANDOFF_STATUSES = ['pending', 'challenge', 'failed', 'fallback']

/** Maximum chunks in one round. More than this is too much to paste at once. */
export const MAX_ROUND_CHUNKS = 12

/** Default number of chunks in a round: one chunk is the easiest to paste. */
export const DEFAULT_ROUND_CHUNKS = 1

/** The page the user opens; PES-ALC never calls it itself. */
export const HUMANIZER_URL = 'https://cleverhumanizer.ai/'

/** Read the handoff state, or `undefined`. */
export function readHandoffState(stateDir) {
  return readJson(path.join(stateDir, HANDOFF_FILE), undefined)
}

/** Write the handoff state. */
export function writeHandoffState(stateDir, state) {
  return writeJson(path.join(stateDir, HANDOFF_FILE), state)
}

/** Chunks that still need a humanized result, in report order. */
export function handoffQueue(proseState) {
  return (proseState?.jobs ?? []).filter(job => HANDOFF_STATUSES.includes(job.status))
}

/** Clamp a requested round size. */
function clampRoundSize(value) {
  const size = Number.isFinite(value) ? Math.floor(value) : DEFAULT_ROUND_CHUNKS
  return Math.min(MAX_ROUND_CHUNKS, Math.max(1, size))
}

/**
 * Choose the chunks for one round. Small chunks the site refuses are skipped:
 * they are handled by `prose local` or left as short sections.
 */
export function selectRoundChunks(proseState, options = {}) {
  const queue = handoffQueue(proseState).filter(job => job.words >= MIN_WORDS)
  if (queue.length === 0) return []
  const size = options.all === true ? MAX_ROUND_CHUNKS : clampRoundSize(options.limit)
  const maxWords = Number.isFinite(options.maxWords) ? Math.max(MIN_WORDS, options.maxWords) : 2400
  const selected = []
  let words = 0
  for (const job of queue) {
    if (selected.length >= size) break
    if (selected.length > 0 && words + job.words > maxWords) break
    selected.push(job)
    words += job.words
  }
  return selected
}

/** The chunks of a round as the caller presents them. */
function presentChunks(proseState, ids) {
  const chunks = []
  for (const id of ids) {
    const job = (proseState.jobs ?? []).find(candidate => candidate.id === id)
    if (job === undefined) continue
    chunks.push({ id: job.id, section: job.section, words: job.words, source: job.source })
  }
  return chunks
}

/** The active, still-open round, or `undefined`. */
export function activeRound(handoff) {
  if (handoff === null || typeof handoff !== 'object' || handoff.active === null || handoff.active === undefined) return undefined
  return (handoff.rounds ?? []).find(round => round.round === handoff.active && round.status === 'open')
}

/** Mark the handoff metadata on the prose state so the gate and status can see it. */
function recordHandoffOnProse(stateDir, { opened, received = 0 }) {
  const prose = readProseState(stateDir)
  if (prose === undefined) return
  const humanizer = prose.humanizer ?? {}
  const previous = humanizer.handoff ?? {}
  humanizer.handoff = {
    requestedBy: 'user',
    ...previous,
    at: previous.at ?? nowIso(),
    updatedAt: nowIso(),
    opened: (previous.opened ?? 0) + (opened ? 1 : 0),
    received: (previous.received ?? 0) + received,
  }
  prose.humanizer = humanizer
  writeJson(path.join(stateDir, 'prose.json'), prose)
}

/** Render the pack file a user can open instead of copying from the chat. */
function packText(round, chunks, siteUrl) {
  const lines = [
    `# Manual humanizer round ${round.round}`,
    '',
    `Open ${siteUrl} in your browser. Paste one chunk at a time into the "Original text" box,`,
    'press "Humanize AI", wait for "Result text", then copy that result back into the chat.',
    '',
  ]
  if (chunks.length === 1) {
    lines.push('Send the copied result back as a normal chat message. No label is needed for one chunk.', '')
  } else {
    lines.push('Send the results back in one message, each after a label line:', '')
    for (const chunk of chunks) lines.push(`${chunk.id}:`)
    lines.push('')
  }
  chunks.forEach((chunk, index) => {
    lines.push(`## Chunk ${index + 1} of ${chunks.length}: ${chunk.id} - ${chunk.section} (${chunk.words} words)`, '')
    lines.push(`----- PASTE START ${chunk.id} -----`)
    lines.push(chunk.source)
    lines.push(`----- PASTE END ${chunk.id} -----`, '')
  })
  return `${lines.join('\n')}\n`
}

/** Render the reply template written for the user. */
function replyTemplate(round, chunks) {
  const lines = [`# Reply template for manual humanizer round ${round.round}`, '']
  if (chunks.length === 1) {
    lines.push('Paste the "Result text" from cleverhumanizer.ai below this line, then send it:', '', '----- RESULT -----', '')
  } else {
    lines.push('Paste each "Result text" under its own label, then send the whole message:', '')
    for (const chunk of chunks) lines.push(`${chunk.id}:`, '')
  }
  return `${lines.join('\n')}\n`
}

/**
 * Open a manual round, or return the round that is already open.
 *
 * Opening requires `confirmedBy: "user"`: the agent must have asked the user
 * whether they want to paste chunks themselves. That keeps the manual path a
 * user decision instead of a quiet shortcut around the site.
 */
export function openHandoff({ stateDir, limit, all, maxWords, confirmedBy }) {
  if (confirmedBy !== 'user') {
    const error = new Error('Ask the user first: "Do you want to paste the chunks into cleverhumanizer.ai yourself, or should I rewrite them locally?" Then call handoff open with confirmed_by "user" only if they chose to paste.')
    error.code = 'needs_user_confirmation'
    throw error
  }
  const prose = readProseState(stateDir)
  if (prose === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')

  const existing = readHandoffState(stateDir)
  const handoff = existing ?? {
    version: 1,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    site: HUMANIZER_URL,
    active: null,
    rounds: [],
  }
  const active = activeRound(handoff)
  if (active !== undefined) {
    // A re-prepared report can reuse the same chunk ids for different text.
    // Never show the user a chunk that no longer matches the round.
    const stale = active.ids.some((id) => {
      const job = (prose.jobs ?? []).find(candidate => candidate.id === id)
      const recorded = active.sourceHashes?.[id]
      return job === undefined || (recorded !== undefined && sha256(job.source) !== recorded)
    })
    if (stale) {
      active.status = 'cancelled'
      active.closedAt = nowIso()
      active.cancelReason = 'the report content changed'
      handoff.active = null
      handoff.updatedAt = nowIso()
      writeHandoffState(stateDir, handoff)
    } else {
      const chunks = presentChunks(prose, active.ids)
      if (chunks.length > 0) {
        return {
          opened: false,
          reason: 'active',
          round: active.round,
          chunks,
          single: chunks.length === 1,
          site: handoff.site ?? HUMANIZER_URL,
          summary: summarise(prose),
          files: active.files ?? {},
          progress: progressOf(prose, handoff),
        }
      }
      // Every chunk in the round is already done; close it and continue below.
      active.status = 'received'
      active.closedAt = nowIso()
      handoff.active = null
    }
  }

  const selected = selectRoundChunks(prose, { limit, all, maxWords })
  if (selected.length === 0) {
    handoff.updatedAt = nowIso()
    writeHandoffState(stateDir, handoff)
    const summary = summarise(prose)
    const queue = handoffQueue(prose)
    const shortChunks = queue.filter(job => job.words < MIN_WORDS)
    return {
      opened: false,
      reason: queue.length > 0 ? 'short' : 'done',
      shortChunks: shortChunks.map(job => ({ id: job.id, section: job.section, words: job.words })),
      summary,
      progress: progressOf(prose, handoff),
    }
  }
  const roundNumber = (handoff.rounds ?? []).reduce((max, round) => Math.max(max, round.round ?? 0), 0) + 1
  const chunks = selected.map(job => ({ id: job.id, section: job.section, words: job.words, source: job.source }))
  const dir = path.join(stateDir, HANDOFF_DIR)
  ensureDir(dir)
  const round = {
    round: roundNumber,
    at: nowIso(),
    status: 'open',
    confirmedBy: 'user',
    ids: chunks.map(chunk => chunk.id),
    received: [],
    sourceHashes: Object.fromEntries(chunks.map(chunk => [chunk.id, sha256(chunk.source)])),
    files: {
      pack: path.join(dir, `round-${roundNumber}.md`),
      template: path.join(dir, `round-${roundNumber}-reply.txt`),
    },
  }
  writeText(round.files.pack, packText(round, chunks, handoff.site))
  writeText(round.files.template, replyTemplate(round, chunks))
  handoff.rounds.push(round)
  handoff.active = roundNumber
  handoff.site = HUMANIZER_URL
  handoff.updatedAt = nowIso()
  writeHandoffState(stateDir, handoff)
  recordHandoffOnProse(stateDir, { opened: true })
  return {
    opened: true,
    reason: 'opened',
    round: roundNumber,
    chunks,
    single: chunks.length === 1,
    site: handoff.site ?? HUMANIZER_URL,
    summary: summarise(prose),
    files: { pack: round.files.pack, template: round.files.template },
    progress: progressOf(prose, handoff),
  }
}

/** Done/total counters for status lines. */
function progressOf(prose, handoff) {
  const summary = summarise(prose)
  return {
    done: summary.done,
    total: summary.total,
    pending: summary.pending + summary.challenge + summary.failed + summary.fallback,
    manual: summary.manual,
    local: summary.local_humanized,
    rounds: handoff?.rounds?.length ?? 0,
  }
}

/** Parse a marker-delimited reply (`<<<PES_ALC RESULT j1>>> … <<<END>>>`). */
function parseMarkers(text) {
  const results = new Map()
  const pattern = /<<<PES_ALC RESULT\s+([A-Za-z0-9._-]+)\s*>>>([\s\S]*?)(?:<<<END>>>|<<<END\s+[A-Za-z0-9._-]+\s*>>>|$)/gi
  let match
  while ((match = pattern.exec(text)) !== null) {
    const id = match[1].toLowerCase()
    const body = match[2].trim()
    if (body !== '') results.set(id, body)
  }
  return results
}

/** Parse a label-delimited reply (`j1:` followed by the result, then `j2:`). */
function parseLabels(text) {
  const results = new Map()
  const lines = text.split(/\r?\n/)
  let current = null
  let buffer = []
  const flush = () => {
    if (current !== null) {
      const body = buffer.join('\n').trim()
      if (body !== '') results.set(current, body)
    }
    buffer = []
  }
  for (const line of lines) {
    const label = line.match(/^\s*(?:chunk\s+)?(j\d+(?:\.\d+)?)\s*[:.\-]\s*(.*)$/i)
    if (label !== null) {
      flush()
      current = label[1].toLowerCase()
      if (label[2].trim() !== '') buffer.push(label[2])
      continue
    }
    if (current !== null) buffer.push(line)
  }
  flush()
  return results
}

/** Strip a chat wrapper, code fence or site label the user pasted around the result. */
export function normalizePaste(text) {
  let value = String(text ?? '').replace(/\r\n/g, '\n').trim()
  const fenced = value.match(/^```[a-z]*\n([\s\S]*?)\n```$/i) ?? value.match(/^~~~\n([\s\S]*?)\n~~~$/)
  if (fenced !== null) value = fenced[1].trim()
  // If the user copied the whole site panel, the Result text follows the
  // Original text block. Keep only what comes after that label.
  const resultLabel = value.search(/(?:^|\n)\s*(?:result text|humanized (?:text|version)|version\s*\d+)\s*:?\s*(?:\n|$)/i)
  if (resultLabel > 0 && /original text/i.test(value.slice(0, resultLabel))) {
    value = value.slice(resultLabel).replace(/^[^\n]*\n?/, '').trim()
  }
  value = value
    .replace(/^(?:result text|humanized text|version\s*\d+|(?:here(?:'|’)?s|here (?:is|are)|this is)\s+(?:the\s+)?(?:result|output|humanized\s+(?:version|text)|rewritten\s+(?:version|text)))\s*:?\s*\n+/i, '')
    .replace(/^(?:chunk\s+)?j\d+(?:\.\d+)?\s*[:.\-]?\s*\n+/i, '')
    .replace(/\n+(?:let me know if|hope this helps).*$/i, '')
    .trim()
  const quoted = value.match(/^(["'“”])([\s\S]{2,})\1$/)
  if (quoted !== null) value = quoted[2].trim()
  return value
}

/** Whether a pasted line is the placeholder from the reply template. */
function isPlaceholder(value) {
  return /^\(?\s*(?:the\s+)?result(?:\s+text)?\s+for\s+j\d+(?:\.\d+)?\s*\)?\.?$/i.test(value.trim())
}

/**
 * Parse the user's reply into `{ id: text }`.
 * Accepts marker blocks, `j1:` labels, a single unlabelled paste when the round
 * has one chunk, and an explicit `items` array from the agent.
 * @returns `{ results, error, mode }`.
 */
export function parseHandoffReply(text, ids = []) {
  const wanted = new Set(ids.map(id => String(id).toLowerCase()))
  const source = String(text ?? '')
  if (source.trim() === '') return { results: new Map(), error: 'the reply is empty', mode: 'empty' }

  const markers = parseMarkers(source)
  if (markers.size > 0) {
    const unknown = [...markers.keys()].filter(id => !wanted.has(id))
    return { results: markers, unknown, error: undefined, mode: 'markers' }
  }

  const labels = parseLabels(source)
  if (labels.size > 0) {
    const unknown = [...labels.keys()].filter(id => !wanted.has(id))
    return { results: labels, unknown, error: undefined, mode: 'labels' }
  }

  if (ids.length === 1) {
    return { results: new Map([[String(ids[0]).toLowerCase(), source.trim()]]), unknown: [], error: undefined, mode: 'single' }
  }
  return {
    results: new Map(),
    unknown: [],
    error: `this round has ${ids.length} chunks (${ids.join(', ')}); put each result under its own label line, for example "${ids[0]}:" followed by the result`,
    mode: 'none',
  }
}

/**
 * Store the user's pasted results, then offer the next round or the retry.
 * @returns `{ received, missing, round, next, summary, progress }`.
 */
export function receiveHandoff({ stateDir, text, items, autoNext = true, limit }) {
  const prose = readProseState(stateDir)
  if (prose === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  const handoff = readHandoffState(stateDir)
  const round = activeRound(handoff)
  if (round === undefined) {
    throw new Error('No manual handoff round is open. Ask the user whether they want to paste chunks; if they do, run `pes-alc prose handoff --mode open` first.')
  }

  let parsed
  if (Array.isArray(items) && items.length > 0) {
    const results = new Map()
    for (const item of items) {
      const id = String(item?.id ?? '').trim().toLowerCase()
      const value = String(item?.text ?? '').trim()
      if (id !== '' && value !== '') results.set(id, value)
    }
    const unknown = [...results.keys()].filter(id => !round.ids.map(value => value.toLowerCase()).includes(id))
    parsed = { results, unknown, error: undefined, mode: 'items' }
  } else {
    parsed = parseHandoffReply(text, round.ids)
  }
  if (parsed.error !== undefined) {
    const error = new Error(parsed.error)
    error.code = 'parse'
    error.round = round.round
    error.ids = round.ids
    throw error
  }

  const received = []
  const accepted = []
  for (const id of round.ids) {
    const raw = parsed.results.get(id.toLowerCase())
    if (raw === undefined) {
      received.push({ id, ok: false, missing: true, errors: ['no result pasted for this chunk'] })
      continue
    }
    const pasted = normalizePaste(raw)
    if (pasted === '' || isPlaceholder(pasted)) {
      received.push({ id, ok: false, missing: true, errors: ['no result pasted for this chunk'] })
      continue
    }
    const result = submitProse({
      stateDir,
      id,
      text: pasted,
      mode: 'manual',
      via: 'user-paste',
      keepPendingOnFailure: true,
    })
    const ok = result.job.status === 'humanized'
    if (ok) {
      accepted.push(id)
      if (!round.received.includes(id)) round.received.push(id)
    }
    received.push({
      id,
      ok,
      errors: result.verdict.errors,
      warnings: result.verdict.warnings,
      words: result.job.words,
    })
  }

  round.updatedAt = nowIso()
  const missing = round.ids.filter(id => !round.received.includes(id))
  const complete = missing.length === 0
  if (complete) {
    round.status = 'received'
    round.closedAt = nowIso()
    handoff.active = null
  }
  handoff.updatedAt = nowIso()
  writeHandoffState(stateDir, handoff)
  recordHandoffOnProse(stateDir, { opened: false, received: accepted.length })

  const freshProse = readProseState(stateDir)
  let next
  if (!complete) {
    const chunks = presentChunks(freshProse, missing)
    next = { kind: 'retry', round: round.round, chunks, single: chunks.length === 1, site: handoff.site ?? HUMANIZER_URL, files: round.files }
  } else if (autoNext !== false) {
    const opened = openHandoff({
      stateDir,
      limit: Number.isFinite(limit) ? limit : round.ids.length,
      confirmedBy: 'user',
    })
    next = opened.opened === true
      ? { kind: 'open', round: opened.round, chunks: opened.chunks, single: opened.single, site: opened.site, files: opened.files }
      : {
          kind: opened.reason === 'done' ? 'done' : opened.reason === 'short' ? 'short' : 'active',
          round: opened.round,
          chunks: opened.chunks ?? [],
          shortChunks: opened.shortChunks ?? [],
          single: opened.single === true,
          site: handoff.site ?? HUMANIZER_URL,
          files: opened.files,
        }
  } else {
    next = { kind: 'paused' }
  }

  return {
    received,
    accepted,
    missing,
    unknown: [...new Set(parsed.unknown ?? [])],
    round: { round: round.round, ids: round.ids, status: round.status },
    next,
    summary: freshProse === undefined ? undefined : summarise(freshProse),
    progress: freshProse === undefined ? undefined : progressOf(freshProse, readHandoffState(stateDir)),
  }
}

/** Report the active round and the remaining queue. */
export function handoffStatus({ stateDir }) {
  const prose = readProseState(stateDir)
  if (prose === undefined) throw new Error('No prose state yet. Run `pes-alc prose prepare` first.')
  const handoff = readHandoffState(stateDir)
  const round = activeRound(handoff)
  const chunks = round === undefined ? [] : presentChunks(prose, round.ids)
  const queue = handoffQueue(prose)
  return {
    active: round === undefined ? undefined : {
      round: round.round,
      at: round.at,
      chunks,
      received: round.received ?? [],
      files: round.files,
    },
    queue: queue.length,
    summary: summarise(prose),
    progress: progressOf(prose, handoff),
    site: handoff?.site ?? 'https://cleverhumanizer.ai/',
  }
}

/**
 * Close the open round without storing anything. `next: "local"` records the
 * user's decision to switch to the local voice, which the gate accepts as the
 * recorded fallback.
 */
export function cancelHandoff({ stateDir, next = 'pause' }) {
  const handoff = readHandoffState(stateDir)
  const round = activeRound(handoff)
  if (round === undefined) return { cancelled: false, reason: 'no open round' }
  round.status = 'cancelled'
  round.closedAt = nowIso()
  round.cancelReason = next
  handoff.active = null
  handoff.updatedAt = nowIso()
  writeHandoffState(stateDir, handoff)
  const prose = readProseState(stateDir)
  if (prose !== undefined && next === 'local') {
    prose.humanizer = {
      ...(prose.humanizer ?? {}),
      localFallback: {
        at: nowIso(),
        reason: 'the user stopped the manual paste and chose a local rewrite',
        requestedBy: 'user',
      },
    }
    writeJson(path.join(stateDir, 'prose.json'), prose)
  }
  return { cancelled: true, round: round.round, next, summary: prose === undefined ? undefined : summarise(prose) }
}

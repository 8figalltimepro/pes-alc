#!/usr/bin/env node
/**
 * PES-ALC CLI.
 *
 * A zero-dependency command line over lib/actions.js. The skill invokes it with
 * the Node already on the student's machine:
 *   node "<skill-dir>/scripts/pes-alc.mjs" <command> [options]
 *
 * Variety of input: named flags (below), or --json '<object>' / --json @file
 * for a raw payload object. Human-readable text goes to stdout; errors go to
 * stderr. Exit codes: 0 success, 1 action/gate error, 2 usage error.
 */
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { ACTIONS, HELP, readProfile, runAction } from '../lib/actions.js'
import { resolvePath } from '../lib/util.js'
import { VERSION } from '../lib/version.js'

const BOOLEAN_FLAGS = new Set(['confirmed', 'save', 'force', 'all'])
const NUMBER_FLAGS = new Set(['cols', 'rows', 'columns', 'wait_ms', 'timeout_ms', 'limit', 'chunk_words', 'max_words'])
const LIST_FLAGS = new Set(['ids', 'paths', 'files'])
const NAMESPACES = {
  capture: ['doctor', 'terminal', 'created', 'native', 'commit', 'intake', 'list'],
  report: ['init', 'build', 'inspect', 'pdf'],
  prose: ['prepare', 'apply', 'handoff', 'local', 'lint', 'status', 'submit', 'revert'],
  safety: ['scan', 'status', 'ack'],
  handoff: ['open', 'receive', 'status', 'cancel'],
}

/** Payload fields each command accepts. Anything else is a usage error, never silently ignored. */
const COMMAND_FIELDS = {
  setup: ['name', 'srn', 'subject', 'humanizer_mode', 'method', 'screenshot_policy', 'confirmed', 'save'],
  brief: ['files', 'text', 'document_text'],
  plan: ['ledger', 'ledger_file', 'strict_quotes'],
  status: [],
  run: ['command', 'cwd', 'label', 'timeout_ms'],
  safety: ['action', 'paths', 'ids', 'reason', 'confirmed_by'],
  capture: ['action', 'mode', 'command', 'cwd', 'name', 'cols', 'rows', 'columns', 'wait_ms', 'timeout_ms', 'app', 'path', 'source', 'note', 'from', 'text', 'title', 'seed', 'style', 'transcript_file', 'html_file'],
  report: ['action', 'force', 'path', 'output', 'spec'],
  prose: ['action', 'mode', 'handoff_action', 'text', 'id', 'ids', 'items', 'limit', 'all', 'max_words', 'confirmed_by', 'reason', 'next', 'chunk_words', 'auto_next'],
  manual: [],
  check: [],
  doctor: [],
  help: [],
}

class UsageError extends Error {}

function toKey(name) {
  return String(name).replace(/-/g, '_')
}

function readJsonArg(raw, bases) {
  const search = Array.isArray(bases) ? bases : [bases]
  let text = raw
  if (raw === '-') text = readFileSync(0, 'utf8')
  else if (raw.startsWith('@')) {
    const name = raw.slice(1)
    let file
    for (const base of search) {
      const candidate = resolvePath(name, base)
      if (existsSync(candidate)) { file = candidate; break }
    }
    if (file === undefined) throw new UsageError(`--json file not found: ${name} (looked in ${search.join(', ')})`)
    text = readFileSync(file, 'utf8')
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new UsageError(`--json is not valid JSON: ${error.message}`)
  }
}

function readTextInput(file, cwd, labDir) {
  const first = resolvePath(file, cwd)
  const second = resolvePath(file, labDir)
  const target = existsSync(first) ? first : (existsSync(second) ? second : first)
  return readFileSync(target, 'utf8').replace(/^\uFEFF/, '')
}

function setFlag(payload, key, value) {
  if (LIST_FLAGS.has(key)) {
    const items = Array.isArray(value) ? value : String(value).split(',').map(part => part.trim()).filter(Boolean)
    const existing = payload[key]
    const base = existing === undefined ? [] : (Array.isArray(existing) ? [...existing] : [existing])
    payload[key] = [...base, ...items]
    return
  }
  payload[key] = value
}

function parseCliValue(key, raw) {
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (NUMBER_FLAGS.has(key)) {
    const n = Number(raw)
    if (!Number.isFinite(n)) throw new UsageError(`--${key.replace(/_/g, '-')} expects a number, got "${raw}"`)
    return n
  }
  return raw
}

function helpText() {
  return [
    `PES-ALC ${VERSION} - complete a university lab or assignment strictly from the brief.`,
    '',
    HELP,
    '',
    'Common options:',
    '  --lab-dir <dir>    work in another lab folder (default: current directory)',
    '  --json @file       load the payload object from JSON (or inline JSON, or - for stdin); prose submit/handoff receive also accept a bare array of {id, text}',
    '  --text-file <f>    read text input from a file (brief, prose handoff/lint/submit)',
    '  --document-text-file <f>  for brief: text you extracted from a file another way',
    '  --out-json         print the full result object as JSON',
    '  --version | --help',
  ].join('\n')
}

function loadConfig() {
  const profile = readProfile()
  const { subjects: _subjects, ...defaults } = profile
  return {
    ...defaults,
    name: process.env.PES_ALC_NAME || profile.name,
    srn: process.env.PES_ALC_SRN || profile.srn,
    subject: process.env.PES_ALC_SUBJECT || profile.subject,
  }
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || ['help', '--help', '-h'].includes(argv[0])) {
    process.stdout.write(`${helpText()}\n`)
    return 0
  }
  if (['--version', 'version'].includes(argv[0])) {
    process.stdout.write(`pes-alc ${VERSION}\n`)
    return 0
  }

  const command = String(argv.shift()).toLowerCase()
  if (!ACTIONS.includes(command)) {
    throw new UsageError(`Unknown command "${command}". Run "pes-alc help" for the command list.`)
  }
  const cwd = process.cwd()
  let payload = {}
  let jsonArray
  let outJson = false

  // Resolve --lab-dir early so --json @file can also be found under the lab folder.
  let earlyLabDir
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--lab-dir' || argv[i] === '--lab_dir') {
      if (argv[i + 1] !== undefined) earlyLabDir = resolvePath(argv[i + 1], cwd)
      break
    }
    if (argv[i].startsWith('--lab-dir=')) {
      earlyLabDir = resolvePath(argv[i].slice('--lab-dir='.length), cwd)
      break
    }
  }
  const jsonBases = earlyLabDir !== undefined ? [cwd, earlyLabDir] : [cwd]

  // First pass: --json payload (may come anywhere) and --lab-dir / --out-json.
  const rest = []
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--json') {
      if (i + 1 >= argv.length) throw new UsageError('--json needs a value: inline JSON, @file.json, or -')
      const parsed = readJsonArg(argv[i + 1], jsonBases)
      if (Array.isArray(parsed)) { jsonArray = parsed; i += 1; continue }
      if (parsed === null || typeof parsed !== 'object') throw new UsageError('--json must be a JSON object (or an array for prose submit items)')
      const unwrapped = parsed.payload !== null && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload) ? parsed.payload : parsed
      payload = { ...unwrapped }
      i += 1
      continue
    }
    if (token.startsWith('--json=')) {
      const parsed = readJsonArg(token.slice('--json='.length), jsonBases)
      if (Array.isArray(parsed)) { jsonArray = parsed; continue }
      if (parsed === null || typeof parsed !== 'object') throw new UsageError('--json must be a JSON object (or an array for prose submit items)')
      const unwrapped = parsed.payload !== null && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload) ? parsed.payload : parsed
      payload = { ...unwrapped }
      continue
    }
    if (token === '--out-json') { outJson = true; continue }
    if (token === '--lab-dir' || token === '--lab_dir') {
      if (i + 1 >= argv.length) throw new UsageError('--lab-dir needs a directory')
      payload.lab_dir = argv[i + 1]
      i += 1
      continue
    }
    if (token.startsWith('--lab-dir=')) { payload.lab_dir = token.slice('--lab-dir='.length); continue }
    rest.push(token)
  }

  // Positional subaction for namespace commands (safety scan, report build, ...).
  if (Object.prototype.hasOwnProperty.call(NAMESPACES, command) && rest.length > 0 && !rest[0].startsWith('-')) {
    const first = rest[0].toLowerCase()
    const allowed = NAMESPACES[command]
    if (allowed.includes(first)) {
      payload.action = first
      rest.shift()
      if (command === 'prose' && first === 'handoff' && rest.length > 0 && NAMESPACES.handoff.includes(rest[0].toLowerCase())) {
        payload.mode = rest[0].toLowerCase()
        rest.shift()
      }
    }
  }
  // Remaining named flags.
  for (let i = 0; i < rest.length; i += 1) {
    let token = rest[i]
    if (!token.startsWith('--')) throw new UsageError(`Unexpected argument "${token}". Flags start with --.`)
    let rawName = token.slice(2)
    let inlineValue
    const eq = rawName.indexOf('=')
    if (eq !== -1) { inlineValue = rawName.slice(eq + 1); rawName = rawName.slice(0, eq) }
    let negated = false
    if (rawName.startsWith('no-') && !BOOLEAN_FLAGS.has(toKey(rawName))) { negated = true; rawName = rawName.slice(3) }
    const key = toKey(rawName)

    let value
    const isBoolean = BOOLEAN_FLAGS.has(key)
    if (isBoolean) {
      if (inlineValue !== undefined) value = !(inlineValue === 'false' || inlineValue === '0')
      else if (rest[i + 1] === 'true' || rest[i + 1] === 'false') { value = rest[i + 1] === 'true'; i += 1 }
      else value = true
      if (negated) value = !value
    } else {
      if (inlineValue !== undefined) value = inlineValue
      else {
        if (i + 1 >= rest.length) throw new UsageError(`--${rawName} needs a value`)
        value = rest[i + 1]
        i += 1
      }
      value = parseCliValue(key, value)
    }

    // Command-specific conveniences.
    if (key === 'file') {
      if (command === 'brief') { setFlag(payload, 'files', value); continue }
      if (command === 'plan') { payload.ledger_file = value; continue }
      if (command === 'capture' && payload.action === 'commit') { payload.path = value; continue }
      if (command === 'report' && payload.action === 'inspect') { payload.path = value; continue }
    }
    if (key === 'text_file' && value !== true) { payload.text = readTextInput(String(value), cwd, resolvePath(payload.lab_dir ?? cwd, cwd)); continue }
    if (key === 'document_text_file' && value !== true) { payload.document_text = readTextInput(String(value), cwd, resolvePath(payload.lab_dir ?? cwd, cwd)); continue }
    if (key === 'items_file' && value !== true) {
      const raw = readTextInput(String(value), cwd, resolvePath(payload.lab_dir ?? cwd, cwd))
      try { payload.items = JSON.parse(raw) } catch (error) { throw new UsageError(`--items-file is not valid JSON: ${error.message}`) }
      continue
    }
    if (key === 'file') throw new UsageError(`--file is not a valid option for "${command}". Use the documented flag or --text-file.`)
    setFlag(payload, key, value)
  }

  // Action defaults for namespace commands.
  if (command === 'capture' && payload.action === undefined) payload.action = 'doctor'
  if (command === 'report' && payload.action === undefined) payload.action = 'build'
  if (command === 'prose' && payload.action === undefined) payload.action = 'status'
  if (command === 'safety' && payload.action === undefined) payload.action = 'scan'

  if (jsonArray !== undefined) {
    const proseItems = command === 'prose' && (payload.action === 'submit' || (payload.action === 'handoff' && String(payload.mode ?? '').toLowerCase() === 'receive'))
    if (proseItems) payload = { ...payload, items: jsonArray }
    else throw new UsageError('--json array form is only supported for prose submit or handoff --mode receive items; other commands need a JSON object.')
  }

  // Plain ledger JSON accepted directly for plan.
  if (command === 'plan' && payload.ledger === undefined && payload.ledger_file === undefined && Array.isArray(payload.deliverables)) {
    payload = { ledger: payload }
  }

  // Reject unknown or misspelled flags/fields instead of silently ignoring them.
  const allowedFields = new Set([...(COMMAND_FIELDS[command] ?? []), 'lab_dir'])
  for (const key of Object.keys(payload)) {
    if (!allowedFields.has(key)) {
      throw new UsageError(`Unknown option --${key.replace(/_/g, '-')} for "${command}". Run "pes-alc help" or see references/cli.md.`)
    }
  }

  const labDir = payload.lab_dir !== undefined ? resolvePath(String(payload.lab_dir), cwd) : cwd
  const config = loadConfig()
  const result = await runAction({ action: command, payload, labDir, config })
  if (outJson) {
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } else {
    process.stdout.write(`${String(result?.text ?? '')}\n`)
  }
  if (result?.ok === false) return 1
  return 0
}

main()
  .then((code) => { process.exitCode = code })
  .catch((error) => {
    if (error instanceof UsageError) {
      process.stderr.write(`PES-ALC usage error: ${error.message}\n`)
      process.exitCode = 2
    } else {
      process.stderr.write(`PES-ALC error: ${error?.message ?? String(error)}\n`)
      process.exitCode = 1
    }
  })

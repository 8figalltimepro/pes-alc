/**
 * Small, dependency-free helpers shared by every PES-ALC module.
 *
 * PES-ALC deliberately imports only Node built-ins so it installs and runs
 * on Windows, macOS and Linux without a build step or a package manager.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

/** The user's home directory (Windows, macOS and Linux). */
export function homeDir() {
  try {
    return homedir() || process.env.HOME || process.env.USERPROFILE || process.cwd()
  } catch {
    return process.env.HOME || process.env.USERPROFILE || process.cwd()
  }
}

/** PES-ALC's per-user profile location (`PES_ALC_HOME` overrides for tests). */
export function profileFile() {
  return path.join(process.env.PES_ALC_HOME || path.join(homeDir(), '.pes-alc'), 'profile.json')
}

/** Platform temporary directory. */
export function tempDir() {
  return tmpdir() || '/tmp'
}

/** Synchronous pause without spawning a shell (`sleep` does not exist on Windows). */
export function sleepSync(ms) {
  const timeout = Math.max(0, Number(ms) || 0)
  if (timeout === 0) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, timeout)
}

/** Remove a file if it exists; never throws. */
export function removeFile(file) {
  try {
    rmSync(file, { force: true })
  } catch {
    // A leftover temporary file is harmless.
  }
}

/**
 * Resolve an executable name against PATH (and PATHEXT on Windows) or return
 * an absolute candidate that exists. Works without a shell or `which`/`where`.
 * @param names - executable names or absolute paths, in preference order.
 * @returns the resolved path, or undefined.
 */
export function findExecutable(names) {
  const list = Array.isArray(names) ? names : [names]
  const pathEntries = String(process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean)
  const extensions = process.platform === 'win32'
    ? String(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : ['']
  const candidatesFor = (name) => {
    if (path.isAbsolute(name)) {
      if (existsSync(name)) return [name]
      if (process.platform === 'win32' && path.extname(name) === '') {
        return extensions.map(ext => `${name}${ext}`).filter(existsSync)
      }
      return []
    }
    const found = []
    for (const dir of pathEntries) {
      const base = path.join(dir, name)
      if (process.platform === 'win32') {
        if (path.extname(name) !== '') {
          if (existsSync(base)) found.push(base)
        } else {
          for (const ext of extensions) {
            const withExt = `${base}${ext}`
            if (existsSync(withExt)) found.push(withExt)
          }
        }
      } else if (existsSync(base)) found.push(base)
    }
    return found
  }
  for (const name of list) {
    const resolved = candidatesFor(String(name))[0]
    if (resolved !== undefined) return resolved
  }
  return undefined
}

/**
 * Run a shell command string portably: `/bin/sh -c` on POSIX and `cmd.exe` on
 * Windows. The caller decides the shell syntax for the OS it runs on.
 */
export function runShell(command, options = {}) {
  const isWindows = process.platform === 'win32'
  const file = isWindows ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh'
  const args = isWindows ? ['/d', '/s', '/c', command] : ['-c', command]
  return spawnSync(file, args, {
    cwd: options.cwd,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 120000,
    maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
    env: options.env ?? process.env,
    windowsHide: options.windowsHide !== false,
  })
}

/**
 * Build an ordered list of executable paths to try: the first match on PATH,
 * then explicit extras (for example a macOS app bundle or a Windows default
 * install path), deduplicated. Falls back to the bare names so the OS loader
 * still gets a chance when our PATH scan finds nothing.
 */
export function binaryCandidates(names, extras = []) {
  const list = Array.isArray(names) ? names : [names]
  const found = findExecutable(list)
  const ordered = []
  for (const candidate of [found, ...extras, ...list]) {
    if (typeof candidate !== 'string' || candidate === '') continue
    if (path.isAbsolute(candidate)) {
      if (existsSync(candidate)) ordered.push(candidate)
    } else if (findExecutable(candidate) !== undefined) {
      ordered.push(candidate)
    }
  }
  if (ordered.length === 0) ordered.push(...list)
  return [...new Set(ordered)]
}

/** Convert a path to forward slashes for manifests and paths shown to a model. */
export function toPosix(file) {
  return String(file ?? '').replace(/\\/g, '/')
}

/** Current time as an ISO-8601 string. */
export function nowIso() {
  return new Date().toISOString()
}

/** Human timestamp for file names: `2026-11-21T10-17-16`. */
export function stamp(value = new Date()) {
  return value.toISOString().replace(/\.\d+Z$/, '').replace(/:/g, '-')
}

/** Create a directory and every parent. */
export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Read JSON, returning `fallback` when the file is missing or unreadable. */
export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

/** Write JSON atomically with a trailing newline. */
export function writeJson(file, value) {
  ensureDir(path.dirname(file))
  const temporary = `${file}.tmp-${process.pid}`
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  return file
}

/** Read UTF-8 text, returning `fallback` when the file is missing. */
export function readText(file, fallback = undefined) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
}

/** Write UTF-8 text atomically. */
export function writeText(file, text) {
  ensureDir(path.dirname(file))
  const temporary = `${file}.tmp-${process.pid}`
  writeFileSync(temporary, String(text), 'utf8')
  renameSync(temporary, file)
  return file
}

/** Write bytes atomically (images and other binary artifacts). */
export function writeBuffer(file, buffer) {
  ensureDir(path.dirname(file))
  const temporary = `${file}.tmp-${process.pid}`
  writeFileSync(temporary, buffer)
  renameSync(temporary, file)
  return file
}

/** SHA-256 of a buffer or string, as lowercase hex. */
export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** Whether a path exists and is a regular file. */
export function isFile(file) {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/** Whether a path exists and is a directory. */
export function isDir(dir) {
  try {
    return statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/** Compress an absolute path with `~` when it lives under the home directory. */
export function tilde(file) {
  const home = homeDir()
  const normalized = String(file ?? '')
  if (home !== '' && (normalized === home || normalized.startsWith(`${home}/`) || normalized.startsWith(`${home}\\`))) {
    return `~${normalized.slice(home.length)}`
  }
  return normalized
}

/** Expand a leading `~` and resolve against a base directory. */
export function resolvePath(value, base = process.cwd()) {
  const raw = String(value ?? '').trim()
  if (raw === '') return base
  const home = homeDir()
  if (raw === '~') return home
  const expanded = raw.startsWith('~/') || raw.startsWith('~\\') ? path.join(home, raw.slice(2)) : raw
  return path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(base, expanded)
}

/** Sleep for a number of milliseconds, settling early when the caller cancels. */
export function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve()
      return
    }
    const timer = setTimeout(resolve, Math.max(0, ms))
    signal?.addEventListener?.('abort', () => {
      clearTimeout(timer)
      resolve()
    }, { once: true })
  })
}

/** Count words the way a marker would: whitespace-separated tokens with letters or digits. */
export function wordCount(text) {
  return String(text ?? '').trim().split(/\s+/).filter(token => /[\p{L}\p{N}]/u.test(token)).length
}

/** Truncate with an explicit marker so a bounded result never lies about being complete. */
export function clip(text, maxChars) {
  const value = String(text ?? '')
  if (value.length <= maxChars) return value
  return `${value.slice(0, maxChars)}\n…truncated (${value.length - maxChars} more characters)`
}

/** Keep the newest `maxLines` lines of a block of text. */
export function tailLines(text, maxLines) {
  const lines = String(text ?? '').replace(/\s+$/, '').split('\n')
  if (lines.length <= maxLines) return lines.join('\n')
  return `…${lines.length - maxLines} earlier lines omitted\n${lines.slice(-maxLines).join('\n')}`
}

/** A filesystem-safe slug for ids and file names. */
export function slug(value, fallback = 'item') {
  const text = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return text === '' ? fallback : text
}

/** Format a byte count for a model-facing message. */
export function formatBytes(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return 'unknown size'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Remove ANSI escape sequences (CSI, OSC, and the two-byte escapes) from
 * captured terminal output so text stays readable.
 */
export function stripAnsi(text) {
  return String(text ?? '')
    // OSC ... BEL or ST
    .replace(/\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g, '')
    // CSI
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
    // other two-byte escapes
    .replace(/\u001B[@-Z\\-_]/g, '')
}

/** Normalize carriage-return progress output into final-line form. */
export function normalizeCarriageReturns(text) {
  const lines = String(text ?? '').split('\n')
  const rendered = lines.map((line) => {
    if (!line.includes('\r')) return line
    const parts = line.split('\r').filter(part => part !== '')
    return parts.length === 0 ? '' : parts[parts.length - 1]
  })
  return rendered.join('\n')
}

/** Collapse trailing spaces and more than two blank lines. */
export function tidyText(text) {
  return String(text ?? '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Replace em dashes and en dashes used as punctuation with plain punctuation. */
export function normalizeDashes(text) {
  return String(text ?? '')
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/\s*\u2013\s*/g, ' to ')
    .replace(/,\s*,/g, ',')
}

/** Numbers used by the humanizer guard, in the order they appear. */
export function numericTokens(text) {
  return (String(text ?? '').match(/\d+(?:[.,]\d+)*/g) ?? []).map(token => token.replace(/,/g, ''))
}

/** Multiset difference: tokens in `wanted` that are missing from `available`. */
export function missingTokens(wanted, available) {
  const pool = [...available]
  const missing = []
  for (const token of wanted) {
    const index = pool.indexOf(token)
    if (index === -1) missing.push(token)
    else pool.splice(index, 1)
  }
  return missing
}

/** Split text into sentences without breaking common abbreviations. */
export function sentences(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value === '') return []
  const guarded = value
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|Eq|No)\./gi, match => match.replace('.', '\u0000'))
    .replace(/\b(\d+)\.(\d+)/g, '$1\u0000$2')
  return guarded
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'([])/)
    .map(part => part.replace(/\u0000/g, '.').trim())
    .filter(part => part !== '')
}

/**
 * Group sentences into runs whose word count stays at or below `limit`.
 * A single sentence longer than the limit is returned on its own so the caller
 * can decide what to do instead of silently cutting it.
 */
export function groupByWords(text, limit) {
  const groups = []
  let current = []
  let words = 0
  for (const sentence of sentences(text)) {
    const count = wordCount(sentence)
    if (current.length > 0 && words + count > limit) {
      groups.push(current.join(' '))
      current = []
      words = 0
    }
    current.push(sentence)
    words += count
  }
  if (current.length > 0) groups.push(current.join(' '))
  return groups
}

/** Stable stringify that sorts keys, for hashing machine state. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/** Whether a file name looks like an image PES-ALC can embed. */
export function isImageName(name) {
  return /\.(png|jpe?g)$/i.test(String(name ?? ''))
}

/** Read a whole file as a Buffer, or `undefined` when missing. */
export function readBuffer(file) {
  try {
    return readFileSync(file)
  } catch {
    return undefined
  }
}

/** List a directory, returning [] when it is missing or unreadable. */
export function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Whether a path exists at all. */
export function exists(file) {
  return existsSync(file)
}

/** One-line error text. */
export function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

export { path }

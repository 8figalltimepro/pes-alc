/**
 * Opt-in created terminal screenshot renderer.
 *
 * Only used when the user explicitly answered YES to "Are faked/created
 * terminal screenshots allowed?" at setup (screenshot_policy:
 * created-allowed). It renders a faithful terminal-window page from a prepared
 * transcript with HTML/CSS in a local Chromium-based browser: the same
 * OS-independent look on macOS, Linux and Windows (live-verified on macOS
 * only). No OS terminal window, screenshot permission or screenshot backend
 * is involved.
 *
 * The rendered pixels are NOT a real screen capture. Provenance records
 * source: created, consent: created-allowed, the transcript hash and the
 * renderer version. The gate (G7) only accepts that source while the setup
 * answer is created-allowed.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findExecutable, isFile } from './util.js'

/** Version of the HTML terminal-window look; recorded in provenance. */
export const CREATED_RENDERER = 'html-terminal-window-v1'

/** Default terminal grid for created screenshots. */
export const CREATED_DEFAULT_GRID = { columns: 120, rows: 30 }

/** Default title-bar text (a terminal-like window title). */
export function defaultCreatedTitle(columns, rows) {
  return 'Terminal — -zsh — ' + columns + '×' + rows
}

const ANSI_COLORS = [
  '#202020', '#ff5c5f', '#6caa71', '#c4ac62', '#6d96b4', '#bd7bcd', '#7ccbcd', '#d8d8d8',
  '#777777', '#ff8486', '#8fc495', '#e0c675', '#8fb7d5', '#d99ce6', '#9fe1e3', '#ffffff',
]

function clampChannel(value) {
  return Math.max(0, Math.min(255, Math.round(Number(value) || 0)))
}

function color256(index) {
  const n = Number(index)
  if (!Number.isFinite(n)) return undefined
  if (n < 16) return ANSI_COLORS[Math.max(0, n)]
  if (n >= 232) {
    const level = 8 + (n - 232) * 10
    const hex = level.toString(16).padStart(2, '0')
    return '#' + hex + hex + hex
  }
  const v = Math.max(0, Math.min(215, n - 16))
  const r = Math.floor(v / 36) * 51
  const g = Math.floor((v % 36) / 6) * 51
  const b = (v % 6) * 51
  return 'rgb(' + r + ',' + g + ',' + b + ')'
}

function rgbColor(r, g, b) {
  return 'rgb(' + clampChannel(r) + ',' + clampChannel(g) + ',' + clampChannel(b) + ')'
}

function applySgr(state, params) {
  const codes = params === '' ? [0] : params.split(';').map(part => Number.parseInt(part === '' ? '0' : part, 10))
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i]
    if (!Number.isFinite(code) || code === 0) {
      state.fg = undefined; state.bg = undefined; state.bold = false; state.dim = false
      state.italic = false; state.underline = false; state.inverse = false; state.strike = false; continue
    }
    if (code === 1) { state.bold = true; continue }
    if (code === 2) { state.dim = true; continue }
    if (code === 3) { state.italic = true; continue }
    if (code === 4) { state.underline = true; continue }
    if (code === 7) { state.inverse = true; continue }
    if (code === 9) { state.strike = true; continue }
    if (code === 22) { state.bold = false; state.dim = false; continue }
    if (code === 23) { state.italic = false; continue }
    if (code === 24) { state.underline = false; continue }
    if (code === 27) { state.inverse = false; continue }
    if (code === 29) { state.strike = false; continue }
    if (code === 39) { state.fg = undefined; continue }
    if (code === 49) { state.bg = undefined; continue }
    if (code >= 30 && code <= 37) { state.fg = ANSI_COLORS[code - 30]; continue }
    if (code >= 90 && code <= 97) { state.fg = ANSI_COLORS[code - 90 + 8]; continue }
    if (code >= 40 && code <= 47) { state.bg = ANSI_COLORS[code - 40]; continue }
    if (code >= 100 && code <= 107) { state.bg = ANSI_COLORS[code - 100 + 8]; continue }
    if (code === 38 || code === 48) {
      const target = code === 38 ? 'fg' : 'bg'
      const mode = codes[i + 1]
      if (mode === 5) { state[target] = color256(codes[i + 2]); i += 2; continue }
      if (mode === 2) { state[target] = rgbColor(codes[i + 2], codes[i + 3], codes[i + 4]); i += 4; continue }
    }
    // Any other SGR code is ignored rather than printed.
  }
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function styleFor(state) {
  const styles = []
  if (state.fg !== undefined) styles.push('color:' + state.fg)
  if (state.bg !== undefined) styles.push('background-color:' + state.bg)
  if (state.bold) styles.push('font-weight:700')
  if (state.dim) styles.push('opacity:0.65')
  if (state.italic) styles.push('font-style:italic')
  if (state.underline) styles.push('text-decoration:underline')
  if (state.strike) styles.push('text-decoration:line-through')
  if (state.inverse) styles.push('color:#111111;background-color:#e6e6e6')
  return styles.join(';')
}

/**
 * Turn a terminal transcript (ANSI SGR colours, bold, underline, 256/truecolor)
 * into an array of safe HTML lines. Other control sequences are dropped.
 */
export function ansiLinesToHtml(input) {
  const text = String(input ?? '').replace(/\r\n?/g, '\n')
  const lines = []
  let current = ''
  let run = ''
  let column = 0
  const state = { fg: undefined, bg: undefined, bold: false, dim: false, italic: false, underline: false, inverse: false, strike: false }
  const flush = () => {
    if (run === '') return
    const styles = styleFor(state)
    current += styles === '' ? escapeHtml(run) : '<span style="' + styles + '">' + escapeHtml(run) + '</span>'
    run = ''
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\u001b') {
      if (text[i + 1] === '[') {
        let j = i + 2
        while (j < text.length && !(text[j] >= '@' && text[j] <= '~')) j += 1
        const final = text[j] ?? ''
        const body = text.slice(i + 2, j)
        if (final === 'm') {
          flush()
          applySgr(state, body.replace(/\?/g, ''))
        }
        i = j + 1
        continue
      }
      if (text[i + 1] === ']') {
        let j = i + 2
        while (j < text.length && text[j] !== '\u0007' && !(text[j] === '\u001b' && text[j + 1] === '\\')) j += 1
        i = j + (text[j] === '\u001b' ? 2 : 1)
        continue
      }
      if (text[i + 1] === '(' || text[i + 1] === ')') { i += 3; continue }
      i += 1
      continue
    }
    if (ch === '\n') {
      flush()
      lines.push(current)
      current = ''
      column = 0
      i += 1
      continue
    }
    if (ch === '\r') { i += 1; continue }
    if (ch === '\t') {
      const spaces = 8 - (column % 8)
      run += ' '.repeat(spaces)
      column += spaces
      i += 1
      continue
    }
    const code = ch.charCodeAt(0)
    if (code < 32 || code === 127) { i += 1; continue }
    run += ch
    column += 1
    i += 1
  }
  flush()
  lines.push(current)
  // A single trailing newline should not add an extra blank line.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Build the standalone HTML terminal-window page used for created screenshots. */
export function buildCreatedHtml({ text, title, columns = 120, rows = 30, cursor = true }) {
  const lines = ansiLinesToHtml(text)
  if (lines.length === 0) throw new Error('The transcript is empty.')
  if (cursor && lines.length > 0) lines[lines.length - 1] += '<span class="cursor">&#9608;</span>'
  const lineHtml = lines.map(line => '<div class="line">' + (line === '' ? '&#8203;' : line) + '</div>').join('')
  const cols = Math.max(40, Math.min(300, Number(columns) || 120))
  const rowCount = Math.max(10, Math.min(120, Number(rows) || 30))
  const windowTitle = String(title ?? defaultCreatedTitle(cols, rowCount))
  return '<!doctype html>\n' +
    '<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<title>PES-ALC created terminal</title>\n' +
    '<style>\n' +
    'html, body { margin: 0; padding: 0; background: transparent; }\n' +
    'body { display: inline-block; }\n' +
    '.stage { display: inline-block; padding: 26px 28px 32px 28px; background: transparent; }\n' +
    '.window { display: block; border-radius: 11px; overflow: hidden; background: #212733; ' +
    'box-shadow: 0 16px 38px rgba(0,0,0,0.42), 0 2px 8px rgba(0,0,0,0.28), 0 0 0 0.5px rgba(255,255,255,0.10); }\n' +
    '.titlebar { height: 32px; background: #212121; display: flex; align-items: center; padding: 0 11px; color: #e9e9e9; ' +
    'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }\n' +
    '.lights { display: flex; align-items: center; gap: 8px; flex: none; }\n' +
    '.light { width: 13px; height: 13px; border-radius: 50%; display: block; }\n' +
    '.light.red { background: #ff5c5f; } .light.yellow { background: #fac800; } .light.green { background: #34c759; }\n' +
    '.folder { margin-left: 15px; flex: none; display: block; }\n' +
    '.wtitle { margin-left: 6px; font-size: 12.5px; font-weight: 600; letter-spacing: 0.15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n' +
    '.terminal { padding: 8px 11px 12px 11px; width: calc(var(--cols) * 1ch + 22px); min-height: calc(var(--rows) * 20px + 20px); ' +
    'background: #212733; color: #e6e6e6; font-family: "SF Mono", Menlo, Monaco, "Cascadia Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace; ' +
    'font-size: 13.5px; line-height: 20px; font-variant-ligatures: none; font-feature-settings: "liga" 0, "calt" 0; ' +
    'letter-spacing: 0; -webkit-font-smoothing: antialiased; white-space: pre-wrap; overflow-wrap: anywhere; }\n' +
    '.line { min-height: 20px; white-space: pre-wrap; overflow-wrap: anywhere; }\n' +
    '.cursor { color: #c7c7c7; }\n' +
    '</style>\n</head>\n<body>\n' +
    '<div class="stage"><div class="window">' +
    '<div class="titlebar"><div class="lights"><span class="light red"></span><span class="light yellow"></span><span class="light green"></span></div>' +
    '<svg class="folder" width="15" height="12" viewBox="0 0 20 16" aria-hidden="true"><path d="M1 3.2C1 2 1.9 1 3.1 1h4.3c.7 0 1.2.3 1.6.8l1 1.2h6.9C18.1 3 19 3.9 19 5.1V12c0 1.2-.9 2.1-2.1 2.1H3.1C1.9 14.1 1 13.2 1 12V3.2z" fill="#58a6ff"/></svg>' +
    '<div class="wtitle">' + escapeHtml(windowTitle) + '</div></div>' +
    '<div class="terminal" style="--cols:' + cols + ';--rows:' + rowCount + '">' + lineHtml + '</div>' +
    '</div></div>\n' +
    '<script>\n' +
    '(function () {\n' +
    '  function report() {\n' +
    '    var r = document.body.getBoundingClientRect();\n' +
    '    document.title = \'PESALC_MEASURE \' + Math.ceil(r.width) + \' \' + Math.ceil(r.height);\n' +
    '  }\n' +
    '  window.addEventListener(\'load\', report);\n' +
    '  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(report); }\n' +
    '  setTimeout(report, 0);\n' +
    '})();\n' +
    '</script>\n</body>\n</html>\n'
}

/** Absolute browser paths worth trying (plus PATH candidates). */
export function browserCandidates() {
  const candidates = []
  const explicit = String(process.env.PES_ALC_BROWSER ?? '').trim()
  if (explicit !== '') candidates.push(explicit)
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    )
  } else if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
    for (const root of roots) {
      candidates.push(
        path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(root, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(root, 'Chromium', 'Application', 'chrome.exe'),
      )
    }
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium')
  }
  candidates.push('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'msedge', 'brave-browser')
  return [...new Set(candidates)]
}

/** Find a Chromium-based browser usable in headless mode (never installs one). */
export function findHeadlessBrowser() {
  for (const candidate of browserCandidates()) {
    if (path.isAbsolute(candidate)) {
      if (isFile(candidate)) {
        const base = path.basename(candidate).toLowerCase()
        const name = base.includes('edge') ? 'Microsoft Edge' : base.includes('brave') ? 'Brave' : base.includes('chromium') ? 'Chromium' : 'Google Chrome'
        return { path: candidate, name }
      }
      continue
    }
    const found = findExecutable(candidate)
    if (found !== undefined && isFile(found)) return { path: found, name: path.basename(found) }
  }
  return undefined
}

/** Summary line for doctor / setup. */
export function createdRendererInfo() {
  const browser = findHeadlessBrowser()
  return browser === undefined
    ? { ready: false, browser: '', browserPath: '' }
    : { ready: true, browser: browser.name, browserPath: browser.path }
}

function chromeBaseArgs(userDataDir) {
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--metrics-recording-only',
    '--user-data-dir=' + userDataDir, '--default-background-color=00000000',
  ]
  if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0) args.push('--no-sandbox')
  return args
}

/**
 * Render a created screenshot from an HTML file via Chrome/Chromium/Edge:
 * first dump the DOM to read the page's measured size, then take a 2x PNG.
 */
export function renderCreatedTerminal({ htmlFile, targetPath, browser, timeoutMs = 90000 }) {
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'pes-alc-render-'))
  const url = pathToFileURL(path.resolve(htmlFile)).href
  try {
    const dump = spawnSync(browser.path, [
      ...chromeBaseArgs(userDataDir), '--window-size=2400,2400', '--dump-dom', '--virtual-time-budget=2000', url,
    ], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 })
    if (dump.error) throw new Error('The headless browser could not start: ' + dump.error.message)
    const match = String(dump.stdout ?? '').match(/PESALC_MEASURE (\d+) (\d+)/)
    if (match === null) {
      throw new Error('The headless browser did not report a page size' + (String(dump.stderr ?? '').trim() !== '' ? ': ' + String(dump.stderr).trim().slice(-400) : '.'))
    }
    const width = Math.max(200, Number(match[1]))
    const height = Math.max(100, Number(match[2]))
    rmSync(targetPath, { force: true })
    const shot = spawnSync(browser.path, [
      ...chromeBaseArgs(userDataDir), '--window-size=' + width + ',' + height, '--force-device-scale-factor=2',
      '--virtual-time-budget=1000', '--screenshot=' + path.resolve(targetPath), url,
    ], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 })
    if (shot.error) throw new Error('The headless browser could not start: ' + shot.error.message)
    if (!isFile(targetPath)) {
      throw new Error('The headless browser did not write a screenshot' + (String(shot.stderr ?? '').trim() !== '' ? ': ' + String(shot.stderr).trim().slice(-400) : '.'))
    }
    return { width: width * 2, height: height * 2, pageWidth: width, pageHeight: height, browserName: browser.name }
  } finally {
    try { rmSync(userDataDir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}
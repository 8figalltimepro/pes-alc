/**
 * Opt-in created terminal screenshot renderer (realistic tight crop).
 *
 * Only used when the user explicitly answered YES to "Are faked/created
 * terminal screenshots allowed?" at setup (screenshot_policy:
 * created-allowed). It renders a terminal crop from a prepared transcript with
 * HTML/CSS + headless Chrome/Chromium/Edge: a bundled wallpaper peeks in narrow,
 * uneven bands around an off-centre terminal window whose own titlebar, theme,
 * font, cursor, padding and DPR are fixed for the whole report (persisted by
 * capture.js). Each screenshot varies only independent per-edge crops and
 * window centering; the whole terminal window and transcript stay intact. No
 * dock, taskbar, menu bar or other desktop chrome is drawn.
 *
 * The rendered pixels are NOT a real screen capture. Provenance records
 * source: created, consent: created-allowed, the shared report look seed,
 * per-capture appearance, transcript/HTML hashes and renderer version. G7 only
 * accepts that source while setup's screenshot answer is created-allowed.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findExecutable, isFile } from './util.js'
import {
  CREATED_DEFAULT_GRID, CREATED_RENDERER, CREATED_STYLES, canonicalCreatedTranscript, defaultCreatedTitle,
  ensureContrast, freshCreatedSeed, normalizeCreatedSeed, normalizeCreatedStyle,
  planCreatedAppearance, planCreatedIdentity, preparedTheme,
} from './created-appearance.js'

export {
  CREATED_DEFAULT_GRID, CREATED_RENDERER, CREATED_STYLES, canonicalCreatedTranscript, defaultCreatedTitle,
  freshCreatedSeed, normalizeCreatedSeed, normalizeCreatedStyle, planCreatedAppearance, planCreatedIdentity,
}

let styleCache
let layoutCache

function builtInStyle() {
  if (styleCache === undefined) styleCache = readFileSync(new URL('./created-style.css', import.meta.url), 'utf8')
  return styleCache
}

function builtInLayout() {
  if (layoutCache === undefined) layoutCache = readFileSync(new URL('./created-layout.js', import.meta.url), 'utf8')
  return layoutCache
}

const wallpaperCache = new Map()

function wallpaperDataUri(file) {
  if (wallpaperCache.has(file)) return wallpaperCache.get(file)
  let uri
  try {
    const buffer = readFileSync(new URL('./created-wallpapers/' + file, import.meta.url))
    uri = 'data:image/jpeg;base64,' + buffer.toString('base64')
  } catch {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 10"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#27445e"/><stop offset="1" stop-color="#a5616b"/></linearGradient></defs><rect width="16" height="10" fill="url(#g)"/></svg>'
    uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  }
  wallpaperCache.set(file, uri)
  return uri
}

function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

const TITLE_ICONS = {
  plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  menu: '<path d="M4.5 7h15M4.5 12h15M4.5 17h15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
}

function titleIcon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (TITLE_ICONS[name] ?? '') + '</svg>'
}

function color256(index, palette) {
  const n = Number(index)
  if (!Number.isFinite(n)) return undefined
  const value = Math.round(n)
  if (value < 0 || value > 255) return undefined
  if (value < 16) return palette[value]
  if (value >= 232) {
    const level = 8 + (value - 232) * 10
    const hex = level.toString(16).padStart(2, '0')
    return '#' + hex + hex + hex
  }
  const cube = value - 16
  const r = Math.floor(cube / 36) * 51
  const g = Math.floor((cube % 36) / 6) * 51
  const b = (cube % 6) * 51
  return 'rgb(' + r + ',' + g + ',' + b + ')'
}

function rgbColor(r, g, b) {
  const channel = value => Math.max(0, Math.min(255, Math.round(Number(value) || 0)))
  return 'rgb(' + channel(r) + ',' + channel(g) + ',' + channel(b) + ')'
}

function applySgr(state, params, theme) {
  const codes = params === '' ? [0] : params.split(';').map(part => Number.parseInt(part === '' ? '0' : part, 10))
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i]
    if (!Number.isFinite(code) || code === 0) {
      state.fg = undefined; state.bg = undefined; state.bold = false; state.dim = false
      state.italic = false; state.underline = false; state.inverse = false; state.strike = false
      continue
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
    if (code >= 30 && code <= 37) { state.fg = theme.ansi[code - 30]; continue }
    if (code >= 90 && code <= 97) { state.fg = theme.ansi[code - 90 + 8]; continue }
    if (code >= 40 && code <= 47) { state.bg = theme.rawAnsi[code - 40]; continue }
    if (code >= 100 && code <= 107) { state.bg = theme.rawAnsi[code - 100 + 8]; continue }
    if (code === 38 || code === 48) {
      const target = code === 38 ? 'fg' : 'bg'
      const mode = codes[i + 1]
      if (mode === 5) {
        if (i + 2 >= codes.length) { i = codes.length; continue }
        const color = color256(codes[i + 2], target === 'fg' ? theme.ansi : theme.rawAnsi)
        if (color !== undefined) state[target] = target === 'fg' ? ensureContrast(color, theme.bg, 3, theme.fg) : color
        i += 2
        continue
      }
      if (mode === 2) {
        const rgb = [codes[i + 2], codes[i + 3], codes[i + 4]]
        if (i + 4 >= codes.length || rgb.some(channel => !Number.isFinite(channel) || channel < 0 || channel > 255)) {
          i = codes.length
          continue
        }
        const color = rgbColor(rgb[0], rgb[1], rgb[2])
        state[target] = target === 'fg' ? ensureContrast(color, theme.bg, 3, theme.fg) : color
        i += 4
        continue
      }
      // Unknown or malformed extended colour: ignore the remainder of this SGR run.
      i = codes.length
      continue
    }
  }
}

function styleFor(state, theme, dimOpacity) {
  const styles = []
  if (state.inverse) {
    styles.push('color:' + (state.bg ?? theme.bg))
    styles.push('background-color:' + (state.fg ?? theme.fg))
  } else {
    if (state.fg !== undefined) styles.push('color:' + state.fg)
    if (state.bg !== undefined) styles.push('background-color:' + state.bg)
  }
  if (state.bold) styles.push('font-weight:700')
  if (state.dim) styles.push('opacity:' + dimOpacity)
  if (state.italic) styles.push('font-style:italic')
  if (state.underline && state.strike) styles.push('text-decoration:underline line-through')
  else if (state.underline) styles.push('text-decoration:underline')
  else if (state.strike) styles.push('text-decoration:line-through')
  return styles.join(';')
}

/**
 * Turn a terminal transcript (ANSI SGR colours, bold, dim, underline, 256/
 * truecolour) into an array of safe HTML lines for a prepared theme.
 */
export function ansiLinesToHtml(input, options = {}) {
  const theme = options.theme ?? preparedTheme(options.themeId ?? 'terminal-pro')
  const dimOpacity = options.dimOpacity ?? 0.76
  const text = String(input ?? '').replace(/\r\n?/g, '\n')
  const lines = []
  let current = ''
  let run = ''
  let column = 0
  const state = { fg: undefined, bg: undefined, bold: false, dim: false, italic: false, underline: false, inverse: false, strike: false }
  const flush = () => {
    if (run === '') return
    const styles = styleFor(state, theme, dimOpacity)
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
          applySgr(state, body.replace(/\?/g, ''), theme)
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
    if (code < 32 || (code >= 0x7f && code <= 0x9f)) { i += 1; continue }
    run += ch
    column += 1
    i += 1
  }
  flush()
  lines.push(current)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function styleVariables(plan, theme, colors) {
  const layout = plan.layout
  const font = plan.font
  const grid = plan.grid
  const entries = [
    ['--cols', String(grid.columns)], ['--rows', String(grid.rows)],
    ['--term-font', font.stack],
    ['--font-size', font.sizePx + 'px'], ['--line-h', font.lineHeightPx + 'px'],
    ['--title-size', font.titleSizePx + 'px'], ['--title-weight', String(font.titleWeight ?? 600)], ['--title-h', layout.titlebarHeight + 'px'],
    ['--pad-x', layout.paddingX + 'px'], ['--pad-top', layout.paddingTop + 'px'], ['--pad-bottom', layout.paddingBottom + 'px'],
    ['--radius', layout.radius + 'px'],
    ['--shadow-y', layout.shadow.offsetY + 'px'], ['--shadow-blur', layout.shadow.blur + 'px'],
    ['--shadow-spread', layout.shadow.spread + 'px'], ['--shadow-alpha', String(layout.shadow.alpha)],
    ['--dim-opacity', String(layout.dimOpacity)],
    ['--term-bg', theme.bg], ['--term-fg', theme.fg], ['--cursor-color', theme.cursor],
    ['--titlebar-bg', colors.titlebarBg], ['--titlebar-fg', colors.titlebarFg], ['--titlebar-border', colors.titlebarBorder],
    ['--tab-active-bg', colors.tabActiveBg], ['--tab-active-fg', colors.tabActiveFg],
    ['--tab-inactive-bg', colors.tabInactiveBg], ['--tab-glyph-bg', colors.tabGlyphBg],
    ['--window-border', colors.windowBorder], ['--scroll-thumb', colors.scrollThumb],
  ]
  return entries.map(entry => entry[0] + ':' + entry[1]).join(';')
}

function titleBarMarkup(plan) {
  const title = escapeHtml(plan.title)
  if (plan.chrome === 'macos') {
    return '<div class="titlebar mac-titlebar"><div class="traffic' + (plan.focused ? '' : ' inactive') + '"><span class="red"></span><span class="yellow"></span><span class="green"></span></div><div class="win-title">' + title + '</div></div>'
  }
  if (plan.chrome === 'windows') {
    const inactive = plan.extraTabs.map(name => '<div class="win-tab inactive"><span class="tab-glyph">&gt;_</span><span class="win-tab-label">' + escapeHtml(name) + '</span></div>').join('')
    const tabs = inactive + '<div class="win-tab active"><span class="tab-glyph">&gt;_</span><span class="win-tab-label">' + title + '</span><span class="win-tab-close">×</span></div>' +
      '<div class="win-tab-plus">+</div><div class="win-tab-chevron">⌄</div>'
    const controls = '<div class="win-controls"><span class="win-btn min">─</span><span class="win-btn max">□</span><span class="win-btn close">✕</span></div>'
    return '<div class="titlebar win-titlebar"><div class="win-tabs">' + tabs + '</div>' + controls + '</div>'
  }
  return '<div class="titlebar gnome-titlebar"><span class="gnome-head-btn left">' + titleIcon('plus') + '</span><div class="win-title">' + title + '</div>' +
    '<div class="gnome-head-right"><span class="gnome-head-btn">' + titleIcon('menu') + '</span><span class="gnome-win-btn">─</span><span class="gnome-win-btn">□</span><span class="gnome-win-btn close">×</span></div></div>'
}

/**
 * Build the standalone HTML page used for one created screenshot.
 * @param options - text, title (optional), columns, rows, cursor, seed, style,
 *   or a precomputed appearance plan.
 */
export function buildCreatedHtml({ text = '', title = '', columns = undefined, rows = undefined, cursor = true, seed = 'default', style = 'auto', appearance = undefined } = {}) {
  const plan = appearance ?? planCreatedAppearance({ text, title, columns, rows, seed, style })
  const theme = preparedTheme(plan.theme.id)
  const colors = chromeColorsFor(plan.chrome, theme)
  const lines = ansiLinesToHtml(text, { theme, dimOpacity: plan.layout.dimOpacity })
  if (lines.length === 0) lines.push('')
  const cursorStyle = cursor === false ? 'none' : plan.cursor
  if (cursorStyle !== 'none') lines[lines.length - 1] += '<span class="cursor cursor-' + cursorStyle + '"></span>'
  const lineHtml = lines.map(line => '<div class="line">' + (line === '' ? '&#8203;' : line) + '</div>').join('')
  const scroll = plan.scrollbar
    ? '<div class="term-scrollbar"><div class="term-thumb" style="height:' + Math.round(plan.scrollbarThumb * 100) + '%"></div></div>'
    : ''
  const terminal = '<div id="created-window" class="term-window">' + titleBarMarkup(plan) +
    '<div class="terminal"><div class="term-content" id="term-content">' + lineHtml + '</div></div>' + scroll + '</div>'
  const wallpaper = wallpaperDataUri(plan.wallpaper.file)
  const desktop = '<div id="desktop" class="desk desk-' + plan.chrome + ' theme-' + theme.appearance + '">' +
    '<div class="wallpaper" style="background-image:url(\'' + wallpaper + '\');background-position:' + plan.wallpaper.position.x + '% ' + plan.wallpaper.position.y + '%;transform:scale(' + plan.wallpaper.zoom + ')"></div>' +
    terminal + '</div>'
  const variables = styleVariables(plan, theme, colors)
  const safePlan = JSON.stringify(plan).replace(/</g, String.fromCharCode(92) + 'u003c').replace(/\u2028/g, String.fromCharCode(92) + 'u2028').replace(/\u2029/g, String.fromCharCode(92) + 'u2029')
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>PES-ALC created screenshot</title>\n<style>\n' +
    builtInStyle() + '\n#desktop{' + variables + '}\n</style>\n</head>\n<body>\n<div id="frame">' + desktop + '</div>\n<script>\n' +
    'window.__PES_ALC_PLAN__ = ' + safePlan + ';\n' + builtInLayout() + '\n</script>\n</body>\n</html>\n'
}

/** Extract the embedded appearance plan from a page written by buildCreatedHtml, if present. */
export function parseCreatedPlanFromHtml(html) {
  const text = String(html ?? '')
  const marker = 'window.__PES_ALC_PLAN__ = '
  const start = text.lastIndexOf(marker)
  if (start < 0) return undefined
  const from = start + marker.length
  const end = text.indexOf('\n', from)
  if (end < 0) return undefined
  const statement = text.slice(from, end).trim()
  if (!statement.endsWith(';')) return undefined
  try {
    const plan = JSON.parse(statement.slice(0, -1))
    if (plan === null || typeof plan !== 'object') return undefined
    if (typeof plan.seed !== 'string' || plan.grid === null || typeof plan.grid !== 'object') return undefined
    if (plan.theme === null || typeof plan.theme !== 'object' || plan.wallpaper === null || typeof plan.wallpaper !== 'object') return undefined
    return plan
  } catch {
    return undefined
  }
}

function chromeColorsFor(chrome, theme) {
  const light = theme.appearance === 'light'
  const base = {
    windowBorder: light ? 'rgba(0,0,0,.20)' : 'rgba(255,255,255,.13)',
    scrollThumb: light ? 'rgba(0,0,0,.22)' : 'rgba(255,255,255,.26)',
    tabActiveBg: theme.bg,
    tabActiveFg: theme.fg,
    tabInactiveBg: light ? 'rgba(0,0,0,.055)' : 'rgba(255,255,255,.075)',
    tabGlyphBg: '#1b1d21',
  }
  if (chrome === 'macos') return { ...base, titlebarBg: light ? '#e8e8ea' : '#2c2c2e', titlebarFg: light ? '#1d1d1f' : '#f2f2f3', titlebarBorder: light ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.07)' }
  if (chrome === 'windows') return { ...base, titlebarBg: light ? '#e5e6ea' : '#202124', titlebarFg: light ? '#1c1c20' : '#f0f0f2', titlebarBorder: light ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.07)' }
  return { ...base, titlebarBg: light ? '#e4e4e7' : '#303034', titlebarFg: light ? '#1f1f22' : '#f2f2f3', titlebarBorder: light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.07)' }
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
 * Render a created screenshot from its HTML file through Chrome/Chromium/Edge.
 * First dumps the DOM to read the JS-computed crop frame and logical layout,
 * then takes a PNG at the planned device scale factor.
 */
export function renderCreatedTerminal({ htmlFile, targetPath, browser, dpr = 2, timeoutMs = 90000 }) {
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'pes-alc-render-'))
  const url = pathToFileURL(path.resolve(htmlFile)).href
  const scale = Number.isFinite(Number(dpr)) && Number(dpr) > 0 ? Number(dpr) : 2
  try {
    const dump = spawnSync(browser.path, [
      ...chromeBaseArgs(userDataDir), '--window-size=2400,2400', '--dump-dom', '--virtual-time-budget=2500', url,
    ], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 })
    if (dump.error) throw new Error('The headless browser could not start: ' + dump.error.message)
    const match = String(dump.stdout ?? '').match(/PESALC_MEASURE (\d+) (\d+)(?: PESALC_INFO ([^<]+))?/)
    if (match === null) {
      throw new Error('The headless browser did not report a page layout' + (String(dump.stderr ?? '').trim() !== '' ? ': ' + String(dump.stderr).trim().slice(-500) : '.'))
    }
    const width = Math.max(200, Number(match[1]))
    const height = Math.max(100, Number(match[2]))
    let layout
    if (match[3] !== undefined) {
      try { layout = JSON.parse(decodeURIComponent(match[3])) } catch { layout = undefined }
    }
    rmSync(targetPath, { force: true })
    const shot = spawnSync(browser.path, [
      ...chromeBaseArgs(userDataDir), '--window-size=' + width + ',' + height, '--force-device-scale-factor=' + scale,
      '--virtual-time-budget=1800', '--screenshot=' + path.resolve(targetPath), url,
    ], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 })
    if (shot.error) throw new Error('The headless browser could not start: ' + shot.error.message)
    if (!isFile(targetPath)) {
      throw new Error('The headless browser did not write a screenshot' + (String(shot.stderr ?? '').trim() !== '' ? ': ' + String(shot.stderr).trim().slice(-500) : '.'))
    }
    return {
      width: Math.round(width * scale), height: Math.round(height * scale), dpr: scale,
      pageWidth: width, pageHeight: height, layout, browserName: browser.name,
    }
  } finally {
    try { rmSync(userDataDir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

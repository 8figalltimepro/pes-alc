/**
 * Seeded appearance planner for PES-ALC's opt-in created screenshots.
 *
 * Exactly four base styles are supported: mac-dark (macOS Terminal Pro),
 * mac-light (macOS Terminal Basic), linux-dark (Linux base dark) and
 * linux-light (Linux base light). All have solid backgrounds only. One report
 * look is chosen from one seed and reused by every capture in a lab;
 * per-capture variation changes only the independent per-edge crops and window
 * centering. No desktop chrome (dock/taskbar/menu bar) is part of the look.
 */
import { createHash, randomBytes } from 'node:crypto'
import { CREATED_THEMES } from './created-themes.js'
import { WALLPAPERS } from './created-wallpapers.js'

export const CREATED_RENDERER = 'html-terminal-window-v3'
export const CREATED_DEFAULT_GRID = { columns: 120, rows: 30 }

/** The only four created-screenshot styles. */
export const CREATED_STYLES = ['mac-dark', 'mac-light', 'linux-dark', 'linux-light']

const STYLES = {
  'mac-dark': { chrome: 'macos', theme: 'terminal-pro', label: 'macOS Terminal — Pro base (dark)' },
  'mac-light': { chrome: 'macos', theme: 'terminal-basic', label: 'macOS Terminal — Basic base (light)' },
  'linux-dark': { chrome: 'gnome', theme: 'linux-base-dark', label: 'Linux Terminal — Ubuntu base (dark)' },
  'linux-light': { chrome: 'gnome', theme: 'linux-base-light', label: 'Linux Terminal — base (light)' },
}

const FONTS = {
  macos: [
    { id: 'menlo', stack: 'Menlo, Monaco, "DejaVu Sans Mono", monospace', weight: 45, sizes: [12.5, 13.5] },
    { id: 'sf-mono', stack: 'ui-monospace, "SF Mono", Menlo, monospace', weight: 25, sizes: [13, 13.5] },
  ],
  gnome: [
    { id: 'dejavu-sans-mono', stack: '"DejaVu Sans Mono", "Liberation Mono", monospace', weight: 40, sizes: [12.5, 14] },
    { id: 'ubuntu-mono', stack: '"Ubuntu Mono", "DejaVu Sans Mono", monospace', weight: 30, sizes: [14, 15.5] },
  ],
}

const CHROME = {
  macos: {
    label: 'macOS Terminal-style window',
    titlebar: [28, 30],
    radius: [10, 12],
    dprs: [[2, 88], [1, 12]],
  },
  gnome: {
    label: 'Linux GNOME Terminal-style window',
    titlebar: [38, 44],
    radius: [10, 12],
    dprs: [[1, 60], [2, 35], [1.25, 5]],
  },
}

const TITLE_PATTERNS = {
  macos: ['display'],
  gnome: ['userpath'],
}

const ASPECTS = [
  { value: 16 / 9, weight: 56 },
  { value: 16 / 10, weight: 24 },
  { value: 3 / 2, weight: 12 },
  { value: 4 / 3, weight: 4 },
  { value: 21 / 9, weight: 4 },
]

function clampRound(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)))
}

function roundToHalf(value) {
  return Math.round(value * 2) / 2
}

function roundTo(value, places) {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

function parseColor(value) {
  const text = String(value ?? '').trim()
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    return [0, 1, 2].map(index => Number.parseInt(text[index + 1] + text[index + 1], 16))
  }
  if (/^#[0-9a-f]{6}$/i.test(text)) {
    return [0, 2, 4].map(index => Number.parseInt(text.slice(index + 1, index + 3), 16))
  }
  const rgb = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
  if (rgb !== null) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return [0, 0, 0]
}

function toHex(rgb) {
  return '#' + rgb.map(channel => clampRound(channel, 0, 255).toString(16).padStart(2, '0')).join('')
}

/** WCAG relative luminance for an sRGB triple. */
function luminance(rgb) {
  const linear = rgb.map(channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

/** WCAG contrast ratio between two colours. */
export function contrastRatio(foreground, background) {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * Move a colour in 5% steps toward black (light backgrounds) or white (dark
 * backgrounds) until it reaches the requested contrast, capped at 60%; fall
 * back to the theme foreground when even the cap is not enough.
 */
export function ensureContrast(color, backgroundColor, minimum = 4.5, fallback = undefined) {
  const foreground = parseColor(color)
  const background = parseColor(backgroundColor)
  if (contrastRatio(foreground, background) >= minimum) return color
  const target = luminance(background) > 0.45 ? [0, 0, 0] : [255, 255, 255]
  for (let percent = 5; percent <= 60; percent += 5) {
    const mixed = foreground.map((channel, index) => Math.round(channel + (target[index] - channel) * percent / 100))
    if (contrastRatio(mixed, background) >= minimum) return toHex(mixed)
  }
  return fallback === undefined ? (luminance(background) > 0.45 ? '#000000' : '#ffffff') : fallback
}

const PREPARED_THEMES = new Map()
for (const raw of CREATED_THEMES) {
  const fg = ensureContrast(raw.fg, raw.bg, 4.5, luminance(parseColor(raw.bg)) > 0.45 ? '#000000' : '#ffffff')
  const ansi = raw.ansi.map(color => ensureContrast(color, raw.bg, 4.5, fg))
  PREPARED_THEMES.set(raw.id, { ...raw, fg, ansi, rawAnsi: raw.ansi, cursor: ensureContrast(raw.cursor, raw.bg, 1.8, fg) })
}

/** Contrast-checked palette for a theme id. */
export function preparedTheme(id) {
  return PREPARED_THEMES.get(id) ?? PREPARED_THEMES.values().next().value
}

/** All prepared themes (for tests and renderer inspection). */
export function allPreparedThemes() {
  return [...PREPARED_THEMES.values()]
}

/** Normalize an optional explicit seed; undefined means "make a fresh one". */
export function normalizeCreatedSeed(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number' && Number.isFinite(value)) value = String(Math.trunc(value))
  if (typeof value !== 'string') throw new Error('--seed must be a short alphanumeric string.')
  const seed = value.trim()
  if (seed === '') return undefined
  if (seed.length > 64 || !/^[A-Za-z0-9._:-]+$/.test(seed)) {
    throw new Error('--seed must be 1-64 characters using letters, digits, dot, underscore, colon or hyphen. Omit it on the first capture to get a fresh random report look seed.')
  }
  return seed
}

/** Fresh 128-bit seed for one capture. */
export function freshCreatedSeed() {
  return randomBytes(16).toString('hex')
}

/** Normalize a style/family flag without allowing Windows or unknown looks. */
export function normalizeCreatedStyle(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === '' || text === 'auto') return 'auto'
  if (['macos', 'mac', 'osx', 'darwin'].includes(text)) return 'macos'
  if (['gnome', 'linux', 'ubuntu'].includes(text)) return 'gnome'
  if (CREATED_STYLES.includes(text)) return text
  throw new Error('--style must be auto, macos, gnome (linux), or one of the four styles: mac-dark, mac-light, linux-dark, linux-light.')
}

/** Canonical transcript used for rendering and seed hashing (LF endings, trailing newline). */
export function canonicalCreatedTranscript(value) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '')
  return text.endsWith('\n') ? text : text + '\n'
}

/** Small deterministic PRNG seeded from a SHA-256 key. */
function makeRng(key) {
  const digest = createHash('sha256').update(key).digest()
  let state = digest.readUInt32LE(0)
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength)
  function next() {
    state = (state + 0x6D2B79F5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296
    return Number.isFinite(value) ? value : view.getUint32(0) / 4294967296
  }
  return {
    next,
    float(min, max) { return min + (max - min) * next() },
    int(min, max) { return Math.floor(min + (max - min + 1) * next()) },
    chance(probability) { return next() < probability },
    pick(list) { return list[Math.min(list.length - 1, Math.floor(next() * list.length))] },
  }
}

function weightedPick(rng, entries, weightOf = (item) => item.weight) {
  const list = entries.map(item => ({ item, weight: Number(weightOf(item)) || 0 })).filter(entry => entry.weight > 0)
  if (list.length === 0) return entries[0]
  const total = list.reduce((sum, entry) => sum + entry.weight, 0)
  let roll = rng.next() * total
  for (const entry of list) {
    roll -= entry.weight
    if (roll < 0) return entry.item
  }
  return list[list.length - 1].item
}

function pickWallpaper(rng) {
  const categories = [...new Set(WALLPAPERS.map(item => item.category))]
  const category = rng.pick(categories)
  const image = rng.pick(WALLPAPERS.filter(item => item.category === category))
  return {
    id: image.id,
    category: image.category,
    file: image.file,
    title: image.title,
    license: image.license,
    position: { x: rng.int(22, 78), y: rng.int(22, 78) },
    zoom: roundTo(rng.float(1, 1.07), 3),
  }
}

/**
 * Derive the terminal title identity only from the confirmed setup values.
 * The titlebar never invents or hard-codes a person's name or subject.
 */
export function createdTitleContext({ name = '', subject = '' } = {}) {
  const rawName = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim()
  const firstWord = rawName.split(/\s+/).filter(Boolean)[0] ?? ''
  let user = firstWord.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (user.length < 2) user = rawName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)
  if (user === '') user = 'student'
  let titlePath = String(subject ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (titlePath.length > 28) titlePath = titlePath.slice(0, 28).replace(/-+$/g, '')
  if (titlePath === '') titlePath = 'lab'
  return { user, path: titlePath }
}

function createdTitleTemplate(chrome, pattern, context) {
  if (chrome === 'gnome' || pattern === 'userpath') return context.user + ': ~/' + context.path
  return context.user + ' — -zsh — {cols}×{rows}'
}

/**
 * Plan the report-look identity shared by every created screenshot in one lab.
 * Exactly four looks are possible: mac-dark, mac-light, linux-dark, linux-light.
 * Window titlebar style, base palette, font, metrics, cursor, DPR, shadow and
 * wallpaper live here; only crop and centering vary per capture.
 * --style may pin a family (macos/gnome) or one exact style id without changing
 * any other draw.
 */
export function planCreatedIdentity({ seed = 'default', style = 'auto', name = '', subject = '' } = {}) {
  const cleanSeed = normalizeCreatedSeed(seed) ?? 'default'
  const requestedStyle = normalizeCreatedStyle(style)
  const key = [CREATED_RENDERER, 'identity', cleanSeed].join('\u0000')
  const rng = makeRng(key)
  const titleContext = createdTitleContext({ name, subject })

  const styleIds = Object.keys(STYLES)
  const styleRoll = rng.next()
  const drawnIndex = Math.min(styleIds.length - 1, Math.floor(styleRoll * styleIds.length))
  let styleId
  if (requestedStyle === 'auto') {
    styleId = styleIds[drawnIndex]
  } else if (styleIds.includes(requestedStyle)) {
    styleId = requestedStyle
  } else {
    const familyIds = styleIds.filter(id => STYLES[id].chrome === requestedStyle)
    styleId = familyIds[drawnIndex % familyIds.length]
  }
  const styleDef = STYLES[styleId]
  const chromeId = styleDef.chrome
  const chrome = CHROME[chromeId]
  const theme = preparedTheme(styleDef.theme)

  const fontChoice = weightedPick(rng, FONTS[chromeId], item => item.weight)
  const fontSize = roundToHalf(rng.float(fontChoice.sizes[0], fontChoice.sizes[1]))
  const lineHeight = roundToHalf(fontSize * rng.float(1.38, 1.52))
  const titleFontSize = roundToHalf(rng.float(12.5, 13.5))
  const padX = rng.int(10, 18)
  const padTop = rng.int(8, 14)
  const padBottom = rng.int(10, 18)
  const titlebarHeight = rng.int(chrome.titlebar[0], chrome.titlebar[1])
  const radius = rng.int(chrome.radius[0], chrome.radius[1])
  const titlebarWeight = 600
  const dimOpacity = roundTo(rng.float(0.72, 0.8), 2)

  // A visible cursor only: block, bar or underline, valid for both families.
  const cursor = weightedPick(rng, [
    { id: 'block', weight: 45 }, { id: 'bar', weight: 25 }, { id: 'underline', weight: 30 },
  ], item => item.weight).id

  const widthRatio = roundTo(rng.float(0.81, 0.90), 3)
  const aspect = weightedPick(rng, ASPECTS, item => item.weight).value
  const wallpaper = pickWallpaper(rng)
  const titlePattern = rng.pick(TITLE_PATTERNS[chromeId])
  const titleTemplate = createdTitleTemplate(chromeId, titlePattern, titleContext)
  const dpr = weightedPick(rng, chrome.dprs, entry => entry[1])[0]
  const shadow = {
    offsetY: rng.int(10, 20),
    blur: rng.int(20, 42),
    alpha: roundTo(rng.float(0.28, 0.42), 2),
    spread: rng.int(-4, 0),
  }

  const identityFingerprint = createHash('sha256').update(key + '\u0000' + chromeId + '\u0000' + theme.id + '\u0000' + titleContext.user + '\u0000' + titleContext.path).digest('hex').slice(0, 12)
  return {
    version: 2,
    renderer: CREATED_RENDERER,
    seed: cleanSeed,
    identityFingerprint,
    style: styleId,
    styleLabel: styleDef.label,
    chrome: chromeId,
    chromeLabel: chrome.label,
    theme: { id: theme.id, label: theme.label, appearance: theme.appearance, bg: theme.bg, fg: theme.fg, cursor: theme.cursor },
    font: { id: fontChoice.id, stack: fontChoice.stack, sizePx: fontSize, lineHeightPx: lineHeight, titleSizePx: titleFontSize, titleWeight: titlebarWeight },
    layout: {
      paddingX: padX, paddingTop: padTop, paddingBottom: padBottom,
      titlebarHeight, radius, dimOpacity,
      widthRatio, aspect, shadow, dpr,
    },
    cursor,
    focused: true,
    wallpaper,
    titleTemplate,
    titlePattern,
    titleContext,
  }
}

/**
 * Synchronize a stored or newly planned look's title with the confirmed setup.
 * Legacy stored looks (hard-coded ada/dbms-lab titles) are migrated to an
 * identity-bearing pattern without changing seed, style, theme or font.
 */
export function applyCreatedIdentityTitle(identity, { name = '', subject = '' } = {}) {
  if (identity === null || typeof identity !== 'object') throw new TypeError('created look identity must be an object')
  const chromeId = identity.chrome === 'gnome' ? 'gnome' : 'macos'
  const context = createdTitleContext({ name, subject })
  const patterns = TITLE_PATTERNS[chromeId]
  let pattern = patterns.includes(identity.titlePattern) ? identity.titlePattern : undefined
  if (pattern === undefined) pattern = chromeId === 'gnome' ? 'userpath' : 'display'
  const titleTemplate = createdTitleTemplate(chromeId, pattern, context)
  const cleanSeed = normalizeCreatedSeed(identity.seed) ?? 'default'
  const key = [CREATED_RENDERER, 'identity', cleanSeed].join('\u0000')
  const fingerprint = createHash('sha256').update(key + '\u0000' + identity.chrome + '\u0000' + String(identity.theme?.id ?? '') + '\u0000' + context.user + '\u0000' + context.path).digest('hex').slice(0, 12)
  if (identity.titlePattern === pattern && identity.titleContext?.user === context.user && identity.titleContext?.path === context.path && identity.titleTemplate === titleTemplate && identity.identityFingerprint === fingerprint) return identity
  return { ...identity, titlePattern: pattern, titleContext: context, titleTemplate, identityFingerprint: fingerprint }
}

/**
 * Plan one created screenshot. Identity (style, base theme, font, window
 * geometry, wallpaper, dpr, cursor) comes from the report identity;
 * only the per-edge crop and window centering are drawn fresh for this capture.
 */
export function planCreatedAppearance({ text = '', title = '', columns = 120, rows = 30, seed = 'default', style = 'auto', identity = undefined, variationHint = '' } = {}) {
  const base = identity ?? planCreatedIdentity({ seed, style })
  if (base === null || typeof base !== 'object' || base.version !== 2 || typeof base.seed !== 'string' || !CREATED_STYLES.includes(base.style) || base.layout === undefined || base.theme === undefined || base.font === undefined || base.wallpaper === undefined) {
    throw new Error('The stored report look is missing or from an incompatible version. Remove .pes-alc/created-appearance.json to start a new look.')
  }
  const cols = clampRound(Number(columns) || 120, 40, 300)
  const rowCount = clampRound(Number(rows) || 30, 10, 120)
  const explicitTitle = String(title ?? '').trim()
  const canonicalText = canonicalCreatedTranscript(text)
  const key = [CREATED_RENDERER, 'variation', base.seed, canonicalText, cols + 'x' + rowCount, String(variationHint ?? '')].join('\u0000')
  const rng = makeRng(key)

  // Aggressive per-edge crops: only narrow wallpaper bands remain around the
  // terminal. created-layout.js keeps the whole window and at least a 4px sliver.
  const crop = {
    left: roundTo(rng.float(0.50, 0.95), 3),
    right: roundTo(rng.float(0.50, 0.95), 3),
    top: roundTo(rng.float(0.50, 0.95), 3),
    bottom: roundTo(rng.float(0.50, 0.95), 3),
  }
  const side = rng.chance(0.46) ? 'left' : (rng.chance(0.92) ? 'right' : 'center')
  const xFraction = side === 'left' ? roundTo(rng.float(0.04, 0.32), 3)
    : side === 'right' ? roundTo(rng.float(0.68, 0.96), 3) : roundTo(rng.float(0.42, 0.58), 3)
  const yFraction = roundTo(rng.float(0.05, 0.9), 3)

  const fallbackContext = base.titleContext ?? createdTitleContext({})
  const template = base.titleTemplate ?? createdTitleTemplate(base.chrome, base.titlePattern ?? (base.chrome === 'gnome' ? 'userpath' : 'display'), fallbackContext)
  const generatedTitle = template.replace('{cols}', String(cols)).replace('{rows}', String(rowCount))
  const chosenTitle = explicitTitle !== '' ? explicitTitle : generatedTitle

  const plan = {
    version: 2,
    renderer: CREATED_RENDERER,
    seed: base.seed,
    grid: { columns: cols, rows: rowCount },
    identityFingerprint: base.identityFingerprint,
    style: base.style,
    styleLabel: base.styleLabel,
    chrome: base.chrome,
    chromeLabel: base.chromeLabel,
    framing: 'region',
    theme: { ...base.theme },
    font: { ...base.font },
    layout: {
      ...base.layout,
      xFraction, yFraction,
      region: crop,
    },
    cursor: base.cursor,
    focused: base.focused ?? true,
    wallpaper: base.wallpaper,
    title: chosenTitle,
  }
  // Fingerprint covers the fixed report look and this capture's crop/centering,
  // but not the label-only title (an explicit --title must not change the look).
  const fingerprintSource = {
    identityFingerprint: plan.identityFingerprint,
    style: plan.style,
    chrome: plan.chrome,
    theme: plan.theme.id,
    font: plan.font,
    layout: plan.layout,
    cursor: plan.cursor,
    wallpaper: plan.wallpaper,
  }
  plan.fingerprint = createHash('sha256').update(JSON.stringify(fingerprintSource)).digest('hex').slice(0, 12)
  return plan
}

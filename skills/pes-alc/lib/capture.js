/**
 * Real capture facade.
 *
 * Real captures come from a real terminal window, application window or screen,
 * a browser/computer-use screenshot, or a user-supplied screenshot file.
 * Separately, when the user explicitly allowed faked/created terminal
 * screenshots at setup (created-allowed), created.js can render a realistic
 * terminal-window image from a transcript. Its provenance says source: created
 * and the gate only accepts that while the setup answer allows it. Platform
 * adapters live in capture-darwin.js, capture-linux.js and capture-win32.js.
 */
import { copyFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { imageInfo } from './docx/image.js'
import {
  ensureDir, errorText, formatBytes, isFile, isImageName, nowIso, profileFile, readBuffer, readJson,
  readdirSyncSafe, runShell, sha256, slug, stamp, tilde, toPosix, writeJson, writeText,
} from './util.js'
import { capabilitiesDarwin, captureTerminalDarwin, captureNativeDarwin } from './capture-darwin.js'
import { capabilitiesLinux, captureTerminalLinux, captureNativeLinux } from './capture-linux.js'
import { capabilitiesWin32, captureTerminalWin32, captureNativeWin32 } from './capture-win32.js'
import { applyCreatedIdentityTitle, buildCreatedHtml, CREATED_RENDERER, CREATED_STYLES, canonicalCreatedTranscript, findHeadlessBrowser, freshCreatedSeed, normalizeCreatedSeed, normalizeCreatedStyle, planCreatedAppearance, planCreatedIdentity, renderCreatedTerminal } from './created.js'
import { findSubjectProfile, normalizeScreenshotPolicy, readLabSetup, rememberSubjectCreatedLook } from './setup.js'

/** Manifest of every committed capture, keyed by lab-relative path. */
export const SHOTS_FILE = 'shots.json'

/** Methods a committed image may honestly come from. */
export const CAPTURE_SOURCES = ['native-terminal', 'native-window', 'native-screen', 'native', 'browser', 'computer', 'user', 'created']

/** Default terminal grid used for real captures. */
export const DEFAULT_TERMINAL_GRID = { columns: 120, rows: 30 }

/** Read the capture manifest. */
export function readShots(stateDir) {
  return readJson(path.join(stateDir, SHOTS_FILE), { version: 1, shots: {} })
}

/** Write the capture manifest. */
export function writeShots(stateDir, manifest) {
  return writeJson(path.join(stateDir, SHOTS_FILE), manifest)
}

/** Resolve a requested terminal grid size (cols 40-300, rows 10-120). */
export function normalizeTerminalGrid(payload = {}, config = {}) {
  const pick = (value, fallback) => {
    const number = Number(value)
    return Number.isFinite(number) ? Math.round(number) : fallback
  }
  const requestedColumns = pick(payload.cols ?? payload.columns, pick(config.terminalCols, DEFAULT_TERMINAL_GRID.columns))
  const requestedRows = pick(payload.rows, pick(config.terminalRows, DEFAULT_TERMINAL_GRID.rows))
  const columns = Math.min(300, Math.max(40, requestedColumns))
  const rows = Math.min(120, Math.max(10, requestedRows))
  return { columns, rows, requested: { columns: requestedColumns, rows: requestedRows } }
}

/** Run a shell command string portably and wait for it. */
export function runCommand({ command, cwd = process.cwd(), timeoutMs = 120000 }) {
  const startedAt = Date.now()
  const result = runShell(command, { cwd, timeoutMs })
  const timedOut = result.error?.code === 'ETIMEDOUT' || result.error?.code === 'ABORT_ERR'
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`
  return {
    text,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    exitCode: result.status ?? null,
    timedOut,
    durationMs: Date.now() - startedAt,
    transport: 'pipe',
    spawnError: result.error === undefined ? undefined : errorText(result.error),
  }
}

/** Save command output as evidence for the number-provenance gate. */
export function saveEvidence({ stateDir, label, command, cwd, result }) {
  const evidenceDir = path.join(stateDir, 'evidence')
  ensureDir(evidenceDir)
  const id = `${slug(label, 'run')}-${stamp()}`
  const file = path.join(evidenceDir, `${id}.txt`)
  const body = [
    `command: ${command}`,
    `cwd: ${cwd}`,
    `transport: ${result.transport}`,
    `exit: ${result.exitCode ?? 'unknown'}`,
    `captured: ${nowIso()}`,
    '',
    result.text,
  ].join('\n')
  writeText(file, body)
  return { file, id, characters: result.text.length, sha256: sha256(result.text) }
}

/** Check that a native capture produced a plausible image. */
export function verifyNativeImage(file) {
  const stats = isFile(file) ? statSync(file) : undefined
  if (stats === undefined) throw new Error('The native capture produced no file.')
  const buffer = readBuffer(file)
  const info = buffer === undefined ? undefined : imageInfo(buffer)
  if (info === undefined) throw new Error('The native capture did not produce a readable PNG or JPEG.')
  return { width: info.width, height: info.height, bytes: buffer.length, blankSuspicion: buffer.length < 12 * 1024 }
}

/** Copy a real image into the lab and record provenance. */
export function commitImage({ labDir, stateDir, sourceImage, relativeName, source, meta = {} }) {
  if (sourceImage === undefined || !isFile(sourceImage)) throw new Error('No captured image to commit.')
  const relative = toPosix(String(relativeName))
  if (relative.startsWith('/') || relative.startsWith('\\') || relative.includes('..') || path.isAbsolute(relative)) {
    throw new Error('The image name must be a path inside the lab folder, such as screenshots/01_output.png')
  }
  if (!isImageName(relative)) throw new Error('Screenshots must be .png or .jpg files.')
  if (!CAPTURE_SOURCES.includes(source)) throw new Error(`A capture source must be one of: ${CAPTURE_SOURCES.join(', ')}.`)
  const buffer = readBuffer(sourceImage)
  if (buffer === undefined) throw new Error('The captured image could not be read back.')
  const info = imageInfo(buffer)
  if (info === undefined) throw new Error('The captured file is not a real PNG or JPEG image.')
  const target = path.resolve(labDir, relative)
  ensureDir(path.dirname(target))
  if (path.resolve(sourceImage) !== target) copyFileSync(sourceImage, target)
  const manifest = readShots(stateDir)
  const record = {
    path: relative,
    source,
    sha256: sha256(buffer),
    width: info.width,
    height: info.height,
    bytes: buffer.length,
    capturedAt: nowIso(),
    ...meta,
  }
  manifest.version = manifest.version ?? 1
  manifest.shots = manifest.shots ?? {}
  manifest.shots[relative] = record
  writeShots(stateDir, manifest)
  return record
}

/** Platform adapters are selected lazily so unit tests can import pure helpers. */
function adapterForPlatform() {
  if (process.platform === 'darwin') {
    return { capabilities: capabilitiesDarwin, captureTerminal: captureTerminalDarwin, captureNative: captureNativeDarwin }
  }
  if (process.platform === 'linux') {
    return { capabilities: capabilitiesLinux, captureTerminal: captureTerminalLinux, captureNative: captureNativeLinux }
  }
  if (process.platform === 'win32') {
    return { capabilities: capabilitiesWin32, captureTerminal: captureTerminalWin32, captureNative: captureNativeWin32 }
  }
  return undefined
}

/** Describe the real capture capabilities of this machine (no harness state needed). */
export function capabilities() {
  let info
  try {
    info = adapterForPlatform()?.capabilities()
  } catch (error) {
    info = undefined
  }
  if (info === undefined) {
    info = {
      platform: process.platform,
      terminal: { ready: false, method: 'not available', tools: [], notes: [`No native capture adapter exists for ${process.platform}.`] },
      window: { ready: false, tools: [], notes: [] },
      screen: { ready: false, tools: [], notes: [] },
      summary: 'not available',
      recommended: 'none',
    }
  }
  const canCaptureHere = Boolean(info.terminal?.ready || info.window?.ready || info.screen?.ready)
  return {
    ...info,
    platform: process.platform,
    arch: process.arch,
    canCaptureHere,
    native: info,
    captureOrder: info.terminal?.ready ? 'native-terminal' : (info.window?.ready || info.screen?.ready ? 'native-window-or-screen' : 'harness-or-manual'),
  }
}

/** Guidance when native terminal capture is not available in this environment. */
function fallbackGuidance(caps, stateDir) {
  const notes = (caps.terminal?.notes ?? []).join(' ')
  const policy = stateDir === undefined ? undefined : normalizeScreenshotPolicy(readLabSetup(stateDir).screenshotPolicy)
  const createdNote = policy === 'created-allowed'
    ? ' The user allowed faked/created terminal screenshots at setup: you may instead run "pes-alc capture created --text-file <transcript.txt> --name <name>" for the realistic HTML-rendered terminal image.'
    : ''
  return [
    'No image was created: the real terminal capture path is not available here.',
    notes,
    'Real screenshot options: (1) if this harness has a computer-use or browser tool, screenshot the real window, save the file, then run "pes-alc capture commit --path <file> --name <name> --source computer" (or browser);',
    '(2) if no tool can capture it, run "pes-alc manual" and ask the user for the named screenshot, then "pes-alc capture intake".',
  ].filter(Boolean).join(' ') + createdNote
}

/**
 * Capture a real terminal window running the exact command, or return text-only
 * evidence plus guidance when this environment has no native capture path.
 */
export async function captureTerminal({ payload, labDir, stateDir, config = {} }) {
  const command = String(payload.command ?? '').trim()
  if (command === '') {
    throw new Error('capture terminal needs --command "<the exact command to run and photograph>".')
  }
  const cwd = payload.cwd !== undefined ? path.resolve(labDir, payload.cwd) : labDir
  const grid = normalizeTerminalGrid(payload, config)
  const caps = capabilities()
  const adapter = adapterForPlatform()
  const targetPath = path.join(stateDir, 'captures', `terminal-${stamp()}.png`)
  ensureDir(path.dirname(targetPath))
  let captured
  if (adapter !== undefined && caps.terminal?.ready === true) {
    try {
      captured = await adapter.captureTerminal({
        command, cwd, targetPath, grid,
        waitMs: Number.isFinite(payload.wait_ms) ? payload.wait_ms : 20000,
        stateDir,
      })
    } catch (error) {
      // The command may already have run and written output before capture failed.
      // Save that real output as evidence, then report the capture error.
      let note = ''
      if (typeof error?.outputText === 'string' && error.outputText.trim() !== '') {
        const evidence = saveEvidence({
          stateDir, label: payload.name ?? 'terminal', command, cwd,
          result: { text: error.outputText, transport: 'native-terminal', exitCode: undefined },
        })
        note = ` The command ran; its output was saved as evidence in ${tilde(evidence.file)}.`
      }
      throw new Error(`${error?.message ?? String(error)}${note}`)
    }
  }
  if (captured === undefined) {
    const result = runCommand({ command, cwd, timeoutMs: payload.timeout_ms })
    const evidence = saveEvidence({ stateDir, label: payload.name ?? 'terminal', command, cwd, result })
    return {
      kind: 'text-only',
      text: result.text,
      evidenceFile: evidence.file,
      guidance: fallbackGuidance(caps, stateDir),
      capabilities: caps,
    }
  }
  const file = captured.file ?? targetPath
  const verified = verifyNativeImage(file)
  const record = {
    id: `terminal-${stamp()}`,
    source: 'native-terminal',
    platform: process.platform,
    command,
    window: captured.window ?? 'terminal',
    bounds: captured.bounds,
    capturedAt: nowIso(),
    file,
    method: captured.method ?? 'native-terminal-window-capture',
    ownership: 'os-window',
    displayKind: process.env.PES_ALC_DISPLAY_KIND || 'desktop',
    outputText: captured.outputText ?? '',
    grid: captured.grid ?? { columns: grid.columns, rows: grid.rows },
    ...verified,
  }
  if (record.method === 'screen-region') {
    record.limitations = ['PrintWindow returned a blank surface; PES-ALC fell back to a foreground CopyFromScreen of the same window rectangle. Keep the window uncovered.']
  }
  let evidence
  if (record.outputText !== '') {
    evidence = saveEvidence({
      stateDir, label: payload.name ?? 'terminal', command, cwd,
      result: { text: record.outputText, transport: 'native-terminal', exitCode: undefined },
    })
  }
  if (payload.name !== undefined && String(payload.name).trim() !== '') {
    record.committed = commitImage({
      labDir, stateDir, sourceImage: file, relativeName: payload.name,
      source: 'native-terminal',
      meta: { nativeCommand: command, grid: record.grid, window: record.window, method: record.method, ownership: record.ownership, displayKind: record.displayKind },
    })
  }
  return { kind: 'native-terminal', capture: record, text: record.outputText ?? '', evidenceFile: evidence?.file, committed: record.committed }
}

/** Photograph a real application window or the whole screen. */
export function nativeCapture({ labDir, stateDir, payload = {}, config = {} }) {
  const mode = payload.mode === 'screen' ? 'screen' : 'window'
  const caps = capabilities()
  const adapter = adapterForPlatform()
  if (adapter === undefined || caps.native?.[mode]?.ready !== true) {
    throw new Error(fallbackGuidance(caps, stateDir))
  }
  const targetPath = path.join(stateDir, 'captures', `${mode}-${stamp()}.png`)
  ensureDir(path.dirname(targetPath))
  const info = adapter.captureNative({ mode, app: payload.app, targetPath, payload })
  const file = info.file ?? targetPath
  const verified = verifyNativeImage(file)
  const record = {
    id: `native-${stamp()}`,
    source: mode === 'screen' ? 'native-screen' : 'native-window',
    platform: process.platform,
    command: info.command,
    window: info.window ?? payload.app,
    bounds: info.bounds,
    capturedAt: nowIso(),
    file,
    method: info.method,
    ownership: mode === 'window' ? 'os-window' : 'os-display',
    displayKind: process.env.PES_ALC_DISPLAY_KIND || 'desktop',
    ...verified,
  }
  if (payload.name !== undefined && String(payload.name).trim() !== '') {
    record.committed = commitImage({
      labDir, stateDir, sourceImage: file, relativeName: payload.name,
      source: record.source,
      meta: { nativeMethod: info.method ?? '', window: record.window, bounds: record.bounds },
    })
  }
  return record
}

/** Sort image files by capture time: timestamp in the file name first, then mtime. */
export function sortByCaptureTime(files) {
  return [...files].sort((left, right) => {
    const leftTime = timeFromName(left) ?? fileTime(left)
    const rightTime = timeFromName(right) ?? fileTime(right)
    if (leftTime === rightTime) return left.localeCompare(right)
    return leftTime - rightTime
  })
}

function fileTime(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

function timeFromName(file) {
  const base = path.basename(file)
  const iso = base.match(/(\d{4})-(\d{2})-(\d{2})[ _T]at? ?(\d{2})[.:-](\d{2})[.:-](\d{2})/i)
  if (iso !== null) return Date.parse(`${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}:${iso[6]}`)
  const compact = base.match(/(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/)
  if (compact !== null) return Date.parse(`${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}`)
  return undefined
}

function safeIsDir(dir) {
  try {
    return statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * Rename user-supplied screenshots onto the names the ledger expects, oldest
 * capture first, recording user provenance for each.
 */
export function intakeScreenshots({ labDir, stateDir, ledger, from }) {
  const sourceDir = from !== undefined ? path.resolve(labDir, from) : path.resolve(labDir, 'screenshots')
  const expected = (ledger?.deliverables ?? [])
    .filter(deliverable => deliverable.kind === 'screenshot' && deliverable.artifact !== '')
    .map(deliverable => deliverable.artifact)
  if (expected.length === 0) throw new Error('The ledger lists no screenshot deliverables, so there is nothing to rename.')
  if (!safeIsDir(sourceDir)) {
    return { ok: false, message: `${sourceDir} does not exist. Ask the user to put the screenshots there.`, expected }
  }
  const files = readdirSyncSafe(sourceDir)
    .filter(name => isImageName(name) && !name.startsWith('.'))
    .map(name => path.join(sourceDir, name))
  if (files.length === 0) return { ok: false, message: `No images found in ${sourceDir}.`, expected }
  if (files.length !== expected.length) {
    return {
      ok: false,
      message: `Found ${files.length} image(s) but the ledger expects ${expected.length}. Do not guess: ask the user which file is which, or re-check the list.`,
      found: files.map(file => path.basename(file)),
      expected,
    }
  }
  const ordered = sortByCaptureTime(files)
  const committed = []
  ordered.forEach((file, index) => {
    const record = commitImage({
      labDir, stateDir, sourceImage: file, relativeName: expected[index],
      source: 'user',
      meta: { originalName: path.basename(file), intakeOrder: index + 1 },
    })
    committed.push(record)
  })
  return { ok: true, committed, mapping: ordered.map((file, index) => ({ from: path.basename(file), to: expected[index] })) }
}


/**
 * Render an opt-in created terminal screenshot from a prepared transcript.
 * Only callable while the setup answer is created-allowed. The HTML window is
 * rendered by a local Chromium-based browser at 2x scale, so the look is the
 * same on every OS (no OS terminal window or screenshot backend is involved).
 */
export async function captureCreated({ payload, labDir, stateDir, config = {} }) {
  const labSetup = readLabSetup(stateDir)
  const policy = normalizeScreenshotPolicy(labSetup.screenshotPolicy)
  if (policy !== 'created-allowed') {
    if (policy === 'real-only') {
      throw new Error('The user chose real-only screenshots at setup (screenshot_policy: real-only), so a created/faked terminal image is not allowed. Use the real capture ladder, or ask the user explicitly "Are faked/created terminal screenshots allowed?" and record a new answer with "pes-alc setup --screenshot-policy ... --confirmed" before using capture created.')
    }
    throw new Error('The screenshot question has not been answered. Ask the user explicitly, "Are faked/created terminal screenshots allowed?", then record the answer with "pes-alc setup --screenshot-policy real-only|created-allowed --confirmed".')
  }
  const transcriptIn = typeof payload.text === 'string' ? payload.text : ''
  if (transcriptIn.trim() === '') {
    throw new Error('capture created needs the terminal transcript: --text-file <file> (or --text "..."). Include the prompt line and the recorded output exactly as they should appear.')
  }
  const canonical = canonicalCreatedTranscript(transcriptIn)
  const grid = normalizeTerminalGrid(payload, config)
  const requestedSeed = normalizeCreatedSeed(payload.seed)
  const requestedStyle = normalizeCreatedStyle(payload.style)
  const explicitTitle = typeof payload.title === 'string' ? payload.title.trim() : ''
  const identityName = String(labSetup.name ?? config.name ?? '').trim()
  const identitySubject = String(labSetup.subject ?? config.subject ?? '').trim()

  // One report look per lab: the first created capture fixes terminal style,
  // base palette, font, wallpaper, dpr and cursor. Later screenshots reuse
  // it and vary only the crop and window centering.
  const identityFile = path.join(stateDir, 'created-appearance.json')
  let identity
  if (isFile(identityFile)) {
    const stored = readJson(identityFile)
    if (stored === null || typeof stored !== 'object' || stored.version !== 2 || stored.identity === null || typeof stored.identity !== 'object' || typeof stored.identity.seed !== 'string' || typeof stored.identity.style !== 'string' || !CREATED_STYLES.includes(stored.identity.style)) {
      throw new Error('The report look file ' + tilde(identityFile) + ' is unreadable or from an incompatible version. Restore it, or remove it to start a new created-screenshot look for this lab.')
    }
    identity = stored.identity
    if (requestedSeed !== undefined && requestedSeed !== identity.seed) {
      throw new Error('All created screenshots in this lab share the report look seed ' + identity.seed + '. Omit --seed or pass that same seed; only the crop and centering vary per screenshot. To start a new look, remove ' + tilde(identityFile) + '.')
    }
    if (requestedStyle !== 'auto' && requestedStyle !== identity.chrome && requestedStyle !== identity.style) {
      throw new Error('All created screenshots in this lab share the ' + identity.style + ' (' + identity.chrome + ') style. Omit --style or repeat --style ' + identity.style + ' / ' + identity.chrome + ' to keep the report consistent. To start a new look, remove ' + tilde(identityFile) + '.')
    }
    const syncedIdentity = applyCreatedIdentityTitle(identity, { name: identityName, subject: identitySubject })
    if (syncedIdentity !== identity) {
      identity = syncedIdentity
      writeJson(identityFile, { ...stored, identity })
    }
  } else {
    const profile = readJson(profileFile(), {}) ?? {}
    const rememberedLook = findSubjectProfile(profile, identitySubject)?.createdLook
    let rememberedSeed
    try { rememberedSeed = normalizeCreatedSeed(rememberedLook?.seed) } catch { rememberedSeed = undefined }
    const rememberedStyle = typeof rememberedLook?.style === 'string' && CREATED_STYLES.includes(rememberedLook.style) ? rememberedLook.style : undefined
    const identitySeed = requestedSeed ?? rememberedSeed ?? freshCreatedSeed()
    const styleChoice = requestedStyle === 'auto' && rememberedStyle !== undefined ? rememberedStyle : requestedStyle
    identity = planCreatedIdentity({ seed: identitySeed, style: styleChoice, name: identityName, subject: identitySubject })
    writeJson(identityFile, { version: 2, seed: identity.seed, style: identity.style, chrome: identity.chrome, savedAt: nowIso(), identity })
  }
  if (labSetup.profileSaved === true && identitySubject !== '') {
    const profile = readJson(profileFile(), {}) ?? {}
    const updated = rememberSubjectCreatedLook(profile, identitySubject, { seed: identity.seed, style: identity.style, chrome: identity.chrome })
    if (updated !== profile) writeJson(profileFile(), updated)
  }
  const variationHint = typeof payload.name === 'string' && payload.name.trim() !== '' ? payload.name.trim() : ''
  const appearance = planCreatedAppearance({ text: canonical, title: explicitTitle, columns: grid.columns, rows: grid.rows, identity, variationHint })

  const createdDir = path.join(stateDir, 'created')
  ensureDir(createdDir)
  const base = 'created-' + stamp()
  let id = base
  for (let n = 2; isFile(path.join(createdDir, id + '.html')); n += 1) id = base + '-' + n
  const transcriptFile = path.join(createdDir, id + '.txt')
  const htmlFile = path.join(createdDir, id + '.html')
  writeText(transcriptFile, canonical)
  const html = buildCreatedHtml({ text: canonical, columns: grid.columns, rows: grid.rows, appearance })
  writeText(htmlFile, html)
  const htmlSha256 = sha256(html)

  const browser = findHeadlessBrowser()
  if (browser === undefined) {
    return {
      kind: 'html-only',
      htmlFile,
      transcriptFile,
      guidance: 'No Chromium-based browser (Google Chrome, Chromium, or Microsoft Edge) was found, so the page was not rendered. Open the template in your harness browser tool at its natural size and take a screenshot to a file under .pes-alc/raw/, then run: pes-alc capture commit --path <png> --name <ledger path> --source created --transcript-file ' + transcriptFile + ' --html-file ' + htmlFile + ' [--note "..."] . Or install Chrome/Edge and rerun capture created.',
    }
  }

  const targetPath = path.join(stateDir, 'captures', id + '.png')
  ensureDir(path.dirname(targetPath))
  let rendered
  try {
    rendered = renderCreatedTerminal({ htmlFile, targetPath, browser, dpr: appearance.layout.dpr })
  } catch (error) {
    throw new Error(error.message + ' The HTML page is ready at ' + tilde(htmlFile) + ': your harness browser tool can screenshot it, then run "pes-alc capture commit --path <png> --name <name> --source created --transcript-file ' + transcriptFile + ' --html-file ' + htmlFile + '".')
  }
  const verified = verifyNativeImage(targetPath)
  const resolved = rendered.layout ?? null
  const recordedAppearance = { ...appearance, resolved }
  const record = {
    id,
    source: 'created',
    platform: process.platform,
    capturedAt: nowIso(),
    file: targetPath,
    method: 'created-terminal-window (' + rendered.browserName + '; ' + CREATED_RENDERER + ')',
    ownership: 'created-image',
    created: true,
    consent: 'created-allowed',
    seed: appearance.seed,
    title: appearance.title,
    grid: { columns: grid.columns, rows: grid.rows },
    appearance: recordedAppearance,
    transcriptFile: toPosix(path.relative(labDir, transcriptFile)),
    transcriptSha256: sha256(canonical),
    htmlFile: toPosix(path.relative(labDir, htmlFile)),
    htmlSha256,
    ...verified,
  }
  if (payload.name !== undefined && String(payload.name).trim() !== '') {
    record.committed = commitImage({
      labDir,
      stateDir,
      sourceImage: targetPath,
      relativeName: payload.name,
      source: 'created',
      meta: {
        method: record.method,
        ownership: record.ownership,
        created: true,
        consent: record.consent,
        title: record.title,
        grid: record.grid,
        seed: record.seed,
        appearance: record.appearance,
        transcriptFile: record.transcriptFile,
        transcriptSha256: record.transcriptSha256,
        htmlFile: record.htmlFile,
        htmlSha256: record.htmlSha256,
        platform: record.platform,
      },
    })
  }
  return { kind: 'created-terminal', capture: record, transcriptFile, htmlFile, committed: record.committed }
}

/** Short human summary of the capture manifest. */
export function captureSummary(stateDir) {
  const manifest = readShots(stateDir)
  const entries = Object.entries(manifest.shots ?? {}).map(([relative, record]) => ({
    path: relative,
    source: record.source,
    at: record.capturedAt,
    dimensions: `${record.width}x${record.height}`,
    bytes: formatBytes(record.bytes),
  }))
  return { count: entries.length, entries }
}

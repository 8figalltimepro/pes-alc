/**
 * macOS real capture adapter: Terminal.app + osascript + screencapture.
 *
 * Verified live on macOS (Terminal window capture, window ids via CGWindowList
 * through a tiny Swift helper, screen and window capture). Needs Screen
 * Recording (screencapture) and Automation (osascript) permission; failure
 * messages say so. This adapter only captures real windows/screens; opt-in
 * created images go through created.js.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import {
  findExecutable, isFile, removeFile, sleepSync, tempDir, writeText,
} from './util.js'

function bin(name) {
  return findExecutable(name) ?? name
}

/** Run an AppleScript snippet and return its trimmed stdout. */
function osascript(script, timeoutMs = 30000) {
  const result = spawnSync(bin('osascript'), ['-e', script], { encoding: 'utf8', timeout: timeoutMs })
  if (result.error) throw new Error(`AppleScript could not run: ${result.error.message}`)
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '').trim() || 'not authorised'
    const hint = /-1743|-25211|not authori[sz]ed/i.test(detail)
      ? ' Grant Automation permission (System Settings -> Privacy & Security -> Automation) to the app running PES-ALC, and Screen Recording permission to it for screencapture.'
      : ''
    throw new Error(`AppleScript failed: ${detail}.${hint}`)
  }
  return String(result.stdout ?? '').trim()
}

function quoteAppleScript(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function parseBounds(value) {
  const numbers = String(value).split(',').map(part => Number.parseFloat(part.trim()))
  if (numbers.length < 4 || numbers.some(number => !Number.isFinite(number))) return undefined
  return { x: Math.round(numbers[0]), y: Math.round(numbers[1]), width: Math.round(numbers[2]), height: Math.round(numbers[3]) }
}

/** Whether Terminal was running before we opened our capture window. */
function terminalWasRunning() {
  try {
    return osascript('tell application "System Events" to (name of processes) contains "Terminal"', 8000) === 'true'
  } catch {
    return true // Do not quit an app whose prior state we could not read.
  }
}

/** All layer-0 windows (all Spaces) through CGWindowList via a Swift helper. */
function listWindows() {
  if (findExecutable('swift') === undefined) return []
  const scriptFile = path.join(tempDir(), `pes-alc-winlist-${process.pid}.swift`)
  const source = [
    'import CoreGraphics',
    'import Foundation',
    'let options: CGWindowListOption = [.excludeDesktopElements]',
    'guard let list = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { exit(1) }',
    'for window in list where (window[kCGWindowLayer as String] as? Int ?? -1) == 0 {',
    '  let owner = window[kCGWindowOwnerName as String] as? String ?? "?"',
    '  let number = window[kCGWindowNumber as String] as? Int ?? 0',
    '  let name = window[kCGWindowName as String] as? String ?? ""',
    '  print("\(number)||\(owner)||\(name)")',
    '}',
  ].join('\n')
  try {
    writeText(scriptFile, source)
    const run = spawnSync(bin('swift'), [scriptFile], { encoding: 'utf8', timeout: 60000 })
    if (run.status !== 0) return []
    return String(run.stdout ?? '')
      .split('\n')
      .map((line) => {
        const [id, owner, ...title] = line.split('||')
        return { id: Number.parseInt(id, 10), owner: owner ?? '', title: title.join('||') }
      })
      .filter(window => Number.isFinite(window.id) && window.id > 0)
  } catch {
    return []
  } finally {
    removeFile(scriptFile)
  }
}

/** Find a CGWindowID for an application owner name. */
function windowIdFor(owner, { exclude = new Set(), titleHas } = {}) {
  const wanted = String(owner).toLowerCase()
  const windows = listWindows().filter(window => window.owner.toLowerCase().includes(wanted) && !exclude.has(window.id))
  if (windows.length === 0) return undefined
  if (titleHas !== undefined) {
    const matched = windows.find(window => window.title.includes(titleHas))
    if (matched !== undefined) return matched.id
  }
  const titled = windows.find(window => window.title.trim() !== '')
  return (titled ?? windows[0]).id
}

function applyTerminalGrid(grid, windowRef) {
  const script = [
    'tell application "Terminal"',
    `  set number of columns of selected tab of ${windowRef} to ${grid.columns}`,
    `  set number of rows of selected tab of ${windowRef} to ${grid.rows}`,
    `  return (number of columns of selected tab of ${windowRef} as text) & "x" & (number of rows of selected tab of ${windowRef} as text)`,
    'end tell',
  ].join('\n')
  try {
    const actual = osascript(script, 10000)
    const match = String(actual).match(/^(\d+)x(\d+)$/)
    if (match !== null) return { columns: Number(match[1]), rows: Number(match[2]) }
  } catch {
    // Capture continues at the default grid; the record states what happened.
  }
  return undefined
}

/** Wait until the Terminal tab is no longer running a process. */
function waitForTerminalIdle(maxWaitMs, windowRef) {
  const deadline = Date.now() + Math.max(1000, maxWaitMs)
  while (Date.now() < deadline) {
    try {
      const busy = osascript(`tell application "Terminal" to get busy of selected tab of ${windowRef}`, 5000)
      if (busy !== 'true') return true
    } catch {
      return false
    }
    sleepSync(300)
  }
  return false
}

/** Pull the command output out of a Terminal tab history buffer. */
function outputFromHistory(history, commandLine) {
  const lines = String(history ?? '').replace(/\r/g, '\n').split('\n')
  const prompt = /^[^\n]*@[^\n]*[%#$]\s*$/
  let start = -1
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].includes(commandLine)) {
      start = index + 1
      break
    }
  }
  const source = start === -1 ? lines : lines.slice(start)
  const output = []
  for (const line of source) {
    if (prompt.test(line.trim())) break
    output.push(line)
  }
  return output.join('\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}

/** Capture capabilities on macOS. */
export function capabilitiesDarwin() {
  const screencapture = findExecutable('screencapture')
  const osascriptBin = findExecutable('osascript')
  const swift = findExecutable('swift')
  const terminalReady = Boolean(screencapture && osascriptBin)
  const tools = []
  if (osascriptBin) tools.push('osascript')
  if (screencapture) tools.push('screencapture')
  if (swift) tools.push('swift')
  tools.push('Terminal.app')
  return {
    platform: 'darwin',
    terminal: {
      ready: terminalReady,
      method: 'Terminal.app window + screencapture',
      tools,
      notes: terminalReady
        ? ['Needs Screen Recording and Automation permission once; the macOS prompt is normal.']
        : ['screencapture and osascript are both required for native terminal capture.'],
    },
    window: {
      ready: Boolean(screencapture),
      tools: screencapture ? ['screencapture', ...(swift ? ['CGWindowList via swift'] : ['System Events bounds'])] : [],
      notes: swift ? [] : ['Swift is not installed; window capture falls back to System Events bounds.'],
    },
    screen: { ready: Boolean(screencapture), tools: screencapture ? ['screencapture'] : [], notes: [] },
    summary: terminalReady
      ? `macOS: Terminal.app + screencapture${swift ? ' + CGWindowList' : ''}`
      : (screencapture ? 'macOS: screencapture (no osascript for terminal windows)' : 'not detected'),
    recommended: terminalReady ? 'terminal' : (screencapture ? 'window' : 'none'),
  }
}

/** Take a real screenshot of a Terminal.app window running the command. */
export async function captureTerminalDarwin({ command, cwd, targetPath, grid, waitMs = 20000 }) {
  const screencapture = findExecutable('screencapture')
  const osascriptBin = findExecutable('osascript')
  if (screencapture === undefined || osascriptBin === undefined) {
    throw new Error('macOS terminal capture needs both screencapture and osascript on PATH.')
  }
  const wasRunning = terminalWasRunning()
  const before = new Set(listWindows().map(window => window.id))
  let windowRef = 'front window'
  let appleWindowId
  let outputText
  let bounds
  let actualGrid
  try {
    // Open a fresh window first. `clear` gives a clean screen; the real command
    // runs in the interactive shell afterwards so its prompt and command show.
    const created = osascript('tell application "Terminal" to do script "clear"')
    const match = String(created).match(/window id (\d+)/)
    if (match !== null) {
      appleWindowId = Number(match[1])
      windowRef = `window id ${appleWindowId}`
    }
    try {
      osascript('tell application "Terminal" to activate', 10000)
    } catch {
      // Activation is best effort; window-id capture below still targets our window.
    }
    actualGrid = applyTerminalGrid(grid, windowRef)
    const displayCommand = `cd ${quoteAppleScript(cwd)} && ${command}`
    osascript(`tell application "Terminal" to do script ${JSON.stringify(displayCommand)} in ${windowRef}`)
    waitForTerminalIdle(waitMs, windowRef)
    sleepSync(450)

    const gridTitle = `${grid.columns}×${grid.rows}`
    const newTerminalWindows = listWindows().filter(window => window.owner.toLowerCase().includes('terminal') && !before.has(window.id))
    let cgId = newTerminalWindows.find(window => window.title.includes(gridTitle))?.id
    if (cgId === undefined && appleWindowId !== undefined && newTerminalWindows.some(window => window.id === appleWindowId)) {
      cgId = appleWindowId
    }
    if (cgId === undefined && newTerminalWindows.length === 1) cgId = newTerminalWindows[0].id
    let captured = false
    if (cgId !== undefined) {
      const run = spawnSync(screencapture, [`-l${cgId}`, '-o', '-x', targetPath], { encoding: 'utf8', timeout: 60000 })
      captured = run.status === 0 && isFile(targetPath)
    }
    if (!captured) {
      try {
        const positionAndSize = osascript('tell application "System Events" to tell process "Terminal" to get {position, size} of window 1', 10000)
        bounds = parseBounds(positionAndSize)
      } catch {
        bounds = undefined
      }
      if (bounds === undefined) throw new Error('Could not find the Terminal window to capture. Grant Automation/Screen Recording permission and retry, or use a computer-use tool.')
      const run = spawnSync(screencapture, ['-x', `-R${bounds.x},${bounds.y},${bounds.width},${bounds.height}`, targetPath], { encoding: 'utf8', timeout: 60000 })
      if (run.status !== 0 || !isFile(targetPath)) {
        throw new Error(`screencapture failed: ${String(run.stderr ?? '').trim() || `exit ${run.status}`}. Grant Screen Recording permission to the app running PES-ALC.`)
      }
    }
    try {
      const history = osascript(`tell application "Terminal" to get history of selected tab of ${windowRef}`, 15000)
      outputText = outputFromHistory(history, command)
    } catch {
      outputText = undefined
    }
    return { file: targetPath, window: 'Terminal', bounds, grid: actualGrid ?? grid, outputText: outputText ?? '' }
  } finally {
    // Close only the window this capture opened; leave existing Terminal use alone.
    try {
      osascript(`tell application "Terminal" to close ${windowRef}`, 5000)
    } catch {
      // The window may already be closed.
    }
    if (!wasRunning) {
      try {
        osascript('tell application "Terminal" to quit', 5000)
      } catch {
        // Quitting is best effort.
      }
    }
  }
}

/** Photograph a real macOS window or the screen. */
export function captureNativeDarwin({ mode, app, targetPath }) {
  const screencapture = findExecutable('screencapture')
  if (screencapture === undefined) throw new Error('screencapture is not available on this machine.')
  if (mode === 'screen') {
    const run = spawnSync(screencapture, ['-x', targetPath], { encoding: 'utf8', timeout: 60000 })
    if (run.status !== 0 || !isFile(targetPath)) throw new Error(`screencapture failed: ${String(run.stderr ?? '').trim() || `exit ${run.status}`}`)
    return { file: targetPath, window: undefined, bounds: undefined, method: 'screencapture -x' }
  }
  let targetApp = String(app ?? '').trim()
  if (targetApp === '') {
    targetApp = osascript('tell application "System Events" to get name of first application process whose frontmost is true')
  }
  try {
    osascript(`tell application ${JSON.stringify(targetApp)} to activate`, 10000)
  } catch {
    // Not every target app is AppleScript-activatable; window-id capture still works.
  }
  sleepSync(350)
  const windowId = windowIdFor(targetApp)
  let bounds
  let run
  if (windowId !== undefined) {
    run = spawnSync(screencapture, [`-l${windowId}`, '-o', '-x', targetPath], { encoding: 'utf8', timeout: 60000 })
  } else {
    let positionAndSize
    try {
      positionAndSize = osascript(`tell application "System Events" to tell process ${JSON.stringify(targetApp)} to get {position, size} of window 1`, 10000)
    } catch (error) {
      throw new Error(`Could not read the window of ${targetApp}: ${error.message}. Use a computer-use tool instead.`)
    }
    bounds = parseBounds(positionAndSize)
    if (bounds === undefined) throw new Error(`Could not read the window bounds of ${targetApp}.`)
    run = spawnSync(screencapture, ['-x', `-R${bounds.x},${bounds.y},${bounds.width},${bounds.height}`, targetPath], { encoding: 'utf8', timeout: 60000 })
  }
  if (run.status !== 0 || !isFile(targetPath)) {
    throw new Error(`screencapture failed: ${String(run.stderr ?? '').trim() || `exit ${run.status}`}. Grant Screen Recording permission and retry.`)
  }
  return { file: targetPath, window: targetApp, bounds, method: windowId !== undefined ? 'screencapture -l' : 'screencapture -R' }
}
/**
 * Linux real capture adapter.
 *
 * X11: launches a real terminal emulator in a unique window, waits for a
 * sentinel, captures that window with a real X screenshot backend, and closes
 * the window. Wayland: tries the desktop's native active-window capture
 * (GNOME Shell's gnome-screenshot, KDE's spectacle); generic Wayland does not
 * allow silent per-window capture, so it reports that honestly and leaves the
 * job to a harness computer-use tool or the user. This adapter only captures
 * real windows/screens; opt-in created images go through created.js.
 */
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  ensureDir, findExecutable, isFile, removeFile, sleepSync, writeText,
} from './util.js'

function sessionType() {
  if (process.platform !== 'linux') return 'none'
  if (String(process.env.XDG_SESSION_TYPE ?? '').toLowerCase() === 'wayland' || (process.env.WAYLAND_DISPLAY && !process.env.DISPLAY)) return 'wayland'
  if (process.env.WAYLAND_DISPLAY) return 'wayland'
  if (process.env.DISPLAY) return 'x11'
  return 'none'
}

/** Quote a string for a POSIX shell (single quotes, embedded quotes escaped). */
export function shQuote(value) {
  return "'" + String(value ?? '').replace(/'/g, "'\\''") + "'"
}

function desktopName() {
  return String(process.env.XDG_CURRENT_DESKTOP ?? '').toLowerCase()
}

/** Terminal emulators we can launch with a wrapper script, in preference order. */
function findTerminalEmulator(preferred = []) {
  const candidates = [
    { name: 'xterm', args: (title, cols, rows, script) => ['-T', title, '-geometry', `${cols}x${rows}`, '-e', '/bin/bash', script] },
    { name: 'gnome-terminal', args: (title, cols, rows, script) => ['--title', title, '--', '/bin/bash', script] },
    { name: 'konsole', args: (title, cols, rows, script) => ['--title', title, '-e', '/bin/bash', script] },
    { name: 'xfce4-terminal', args: (title, cols, rows, script) => [`--title=${title}`, '-x', '/bin/bash', script] },
    { name: 'kitty', args: (title, cols, rows, script) => ['--title', title, '/bin/bash', script] },
    { name: 'alacritty', args: (title, cols, rows, script) => ['--title', title, '-e', '/bin/bash', script] },
  ]
  for (const name of preferred) {
    const candidate = candidates.find(entry => entry.name === name)
    if (candidate !== undefined && findExecutable(candidate.name) !== undefined) return candidate
  }
  for (const candidate of candidates) {
    if (findExecutable(candidate.name) !== undefined) return candidate
  }
  return undefined
}

function captureBackendsX11() {
  const tools = []
  if (findExecutable('import')) tools.push('import')
  if (findExecutable('maim')) tools.push('maim')
  if (findExecutable('scrot')) tools.push('scrot')
  if (findExecutable('gnome-screenshot')) tools.push('gnome-screenshot')
  if (findExecutable('spectacle')) tools.push('spectacle')
  if (findExecutable('xwd') && (findExecutable('convert') || findExecutable('magick'))) tools.push('xwd')
  if (process.env.WAYLAND_DISPLAY && findExecutable('grim')) tools.push('grim')
  return tools
}

/** Capture capabilities on Linux. */
export function capabilitiesLinux() {
  const session = sessionType()
  const desktop = desktopName()
  const kdeWayland = session === 'wayland' && desktop.includes('kde')
  const terminalEmu = findTerminalEmulator(kdeWayland ? ['konsole'] : [])
  const xdotool = findExecutable('xdotool') !== undefined
  const backends = captureBackendsX11()
  const kdeTools = Boolean(findExecutable('spectacle') && findExecutable('konsole'))
  const tools = []
  if (terminalEmu) tools.push(terminalEmu.name)
  if (xdotool) tools.push('xdotool')
  tools.push(...backends)
  const x11Ready = session === 'x11' && terminalEmu !== undefined && xdotool && backends.some(tool => tool !== 'grim')
  const waylandReady = kdeWayland && kdeTools
  const ready = x11Ready || waylandReady
  let method = 'not available'
  if (x11Ready) method = `${terminalEmu.name} window + ${backends.find(tool => tool !== 'grim')}`
  else if (waylandReady) method = 'konsole + spectacle --activewindow'
  const notes = []
  if (session === 'wayland') notes.push('Wayland: only KDE Plasma (Konsole + Spectacle active-window) has a documented unattended capture route. GNOME/other Wayland cannot deterministically target a window; use a harness computer-use/browser tool or the manual handoff, or run an X11 inside session.')
  if (session === 'none') notes.push('No DISPLAY/WAYLAND_DISPLAY is set (headless session). Native Linux capture needs a graphical session.')
  if (session === 'x11' && !xdotool) notes.push('Install xdotool (and a terminal emulator + ImageMagick import/scrot) for X11 window capture.')
  return {
    platform: 'linux',
    terminal: { ready, method, tools, notes, session },
    window: { ready: session === 'x11' && xdotool !== undefined && backends.length > 0, tools: xdotool ? ['xdotool', ...backends] : backends, notes: [] },
    screen: { ready: backends.length > 0, tools: backends, notes: [] },
    summary: ready ? `Linux (${session}): ${method}` : `Linux (${session}): native capture not ready`,
    recommended: ready ? 'terminal' : (backends.length > 0 ? 'window' : 'none'),
  }
}

function waitForFile(file, maxWaitMs) {
  const deadline = Date.now() + Math.max(500, maxWaitMs)
  while (Date.now() < deadline) {
    if (isFile(file)) return true
    sleepSync(120)
  }
  return isFile(file)
}

function findWindowByTitle(marker) {
  const xdotool = findExecutable('xdotool')
  if (xdotool === undefined) return undefined
  for (const extra of [['--onlyvisible'], []]) {
    const result = spawnSync(xdotool, ['search', ...extra, '--name', marker], { encoding: 'utf8', timeout: 5000 })
    if (result.status === 0) {
      const ids = String(result.stdout ?? '').trim().split(/\s+/).filter(Boolean)
      if (ids.length > 0) return ids[ids.length - 1]
    }
  }
  return undefined
}

/** Capture an X11 window by id with the first working real backend. Returns the backend label. */
function captureX11Window(windowId, targetPath) {
  const attempts = []
  const add = (name, run) => attempts.push({ name, run })
  const importBin = findExecutable('import')
  if (importBin !== undefined) {
    add('import -frame', () => spawnSync(importBin, ['-frame', '-window', windowId, targetPath], { encoding: 'utf8', timeout: 60000 }))
    add('import', () => spawnSync(importBin, ['-window', windowId, targetPath], { encoding: 'utf8', timeout: 60000 }))
  }
  const maimBin = findExecutable('maim')
  if (maimBin !== undefined) add('maim', () => spawnSync(maimBin, ['-i', windowId, targetPath], { encoding: 'utf8', timeout: 60000 }))
  const xwdBin = findExecutable('xwd')
  const convertBin = findExecutable('convert') ?? findExecutable('magick')
  if (xwdBin !== undefined && convertBin !== undefined) {
    add('xwd+convert', () => {
      const xwdFile = `${targetPath}.xwd`
      const one = spawnSync(xwdBin, ['-id', windowId, '-out', xwdFile], { encoding: 'utf8', timeout: 60000 })
      if (one.status !== 0) { removeFile(xwdFile); return one }
      const two = spawnSync(convertBin, [xwdFile, targetPath], { encoding: 'utf8', timeout: 60000 })
      removeFile(xwdFile)
      return two
    })
  }
  // Active-window backends (scrot -u, gnome-screenshot -w) can only be trusted
  // after activating this exact window succeeded; otherwise they might capture
  // a different real window and mislabel it as the terminal.
  const xdotool = findExecutable('xdotool')
  let activeBackendAllowed = false
  if (xdotool !== undefined) {
    const activation = spawnSync(xdotool, ['windowactivate', '--sync', windowId], { encoding: 'utf8', timeout: 5000 })
    activeBackendAllowed = activation.status === 0
    if (activeBackendAllowed) sleepSync(250)
  }
  const scrotBin = findExecutable('scrot')
  if (activeBackendAllowed && scrotBin !== undefined) add('scrot -u', () => spawnSync(scrotBin, ['-u', targetPath], { encoding: 'utf8', timeout: 60000 }))
  const gnomeBin = findExecutable('gnome-screenshot')
  if (activeBackendAllowed && gnomeBin !== undefined) add('gnome-screenshot -w', () => spawnSync(gnomeBin, ['-w', '-f', targetPath], { encoding: 'utf8', timeout: 60000 }))
  let lastError
  for (const attempt of attempts) {
    removeFile(targetPath)
    try {
      const result = attempt.run()
      if (result.status === 0 && isFile(targetPath)) return attempt.name
      lastError = String(result.stderr ?? '').trim() || `exit ${result.status}`
    } catch (error) {
      lastError = error.message
    }
  }
  throw new Error(`Could not capture the terminal window on this X11 display (${lastError ?? 'no screenshot backend worked'}). Install ImageMagick (import) or scrot, or use your harness computer-use/browser tool.`)
}

export function wrapperScript({ command, cwd, outFile, sentinel, doneFile }) {
  return [
    '#!/usr/bin/env bash',
    'set -o pipefail 2>/dev/null || true',
    `cd ${shQuote(cwd)} || exit 1`,
    'clear',
    `printf '%s\\n' ${shQuote('$ ' + command)}`,
    `eval ${shQuote(command)} 2>&1 | tee ${shQuote(outFile)}`,
    'code=${PIPESTATUS[0]:-$?}',
    `printf '\\n[exit %s]\\n' "$code"`,
    `: > ${shQuote(sentinel)}`,
    `for _ in $(seq 1 400); do [ -f ${shQuote(doneFile)} ] && break; sleep 0.2; done`,
    '',
  ].join('\n')
}

/** Take a real screenshot of a Linux terminal window running the command. */
export async function captureTerminalLinux({ command, cwd, targetPath, grid, waitMs = 25000, stateDir }) {
  const session = sessionType()
  const desktop = desktopName()
  const terminalEmu = findTerminalEmulator(session === 'wayland' && desktop.includes('kde') ? ['konsole'] : [])
  if (session === 'none') throw new Error('No graphical session (DISPLAY/WAYLAND_DISPLAY is unset), so a real terminal window cannot be opened here.')
  if (terminalEmu === undefined) throw new Error('No supported terminal emulator found (tried xterm, gnome-terminal, konsole, xfce4-terminal, kitty, alacritty). Install one, or use a harness computer-use/browser screenshot.')
  const token = Math.random().toString(16).slice(2, 10)
  const marker = `PES-ALC capture ${token}`
  const title = `${marker} — ${command.replace(/\s+/g, ' ').slice(0, 50)}`
  const workDir = path.join(stateDir, 'captures')
  ensureDir(workDir)
  const base = path.join(workDir, `linux-terminal-${token}`)
  const scriptFile = `${base}.sh`
  const outFile = `${base}.out`
  const sentinel = `${base}.sentinel`
  const doneFile = `${base}.done`
  writeText(scriptFile, wrapperScript({ command, cwd, outFile, sentinel, doneFile }))
  const args = terminalEmu.args(title, grid.columns, grid.rows, scriptFile)
  let child
  let windowId
  let method = 'unknown'
  try {
    child = spawn(terminalEmu.name, args, { cwd, env: process.env, detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
    const finished = waitForFile(sentinel, waitMs)
    if (!finished) {
      throw new Error(`The terminal window did not finish the command within ${waitMs} ms. Close the window if it is still open, or raise --wait-ms.`)
    }
    sleepSync(500)
    if (session === 'x11') {
      if (findExecutable('xdotool') === undefined) throw new Error('xdotool is required to locate the terminal window on X11.')
      const deadline = Date.now() + 6000
      while (windowId === undefined && Date.now() < deadline) {
        windowId = findWindowByTitle(marker)
        if (windowId === undefined) sleepSync(200)
      }
      if (windowId === undefined) throw new Error('Could not find the terminal window by its title on X11. The window manager may ignore window titles; install xdotool and a standard terminal, or use a computer-use tool.')
      method = `linux-x11:${captureX11Window(windowId, targetPath)}`
    } else {
      // Wayland: try the desktop's active-window capture. It must be focused.
      let result
      if (desktop.includes('kde') && findExecutable('spectacle') !== undefined) {
        result = spawnSync(findExecutable('spectacle'), ['--background', '--nonotify', '--activewindow', '--output', targetPath], { encoding: 'utf8', timeout: 60000 })
        method = 'kde-wayland:spectacle --activewindow'
      } else {
        throw new Error('Automatic terminal-window capture on this Wayland desktop is not supported. Use the harness computer-use/browser tool for a real screenshot, or the manual handoff.')
      }
      if (result.status !== 0 || !isFile(targetPath)) {
        throw new Error(`Wayland active-window capture failed (${String(result.stderr ?? '').trim() || `exit ${result.status}`}). It may need desktop portal consent. Use the harness computer-use/browser tool or manual handoff.`)
      }
    }
    const outputText = isFile(outFile) ? readFileSync(outFile, 'utf8') : ''
    return { file: targetPath, window: title, bounds: undefined, grid: { columns: grid.columns, rows: grid.rows }, outputText: outputText.trim(), method }
  } catch (error) {
    if (isFile(outFile)) {
      try { const partial = readFileSync(outFile, 'utf8').trim(); if (partial !== '') error.outputText = partial } catch { /* ignore */ }
    }
    throw error
  } finally {
    removeFile(scriptFile)
    try { writeText(doneFile, 'done') } catch { /* ignore */ }
    const xdotool = findExecutable('xdotool')
    if (windowId !== undefined && xdotool !== undefined) {
      try { spawnSync(xdotool, ['windowclose', windowId], { encoding: 'utf8', timeout: 5000 }) } catch { /* ignore */ }
    }
    try { if (child?.pid !== undefined) process.kill(-child.pid, 'SIGTERM') } catch { /* already gone */ }
    removeFile(doneFile)
    removeFile(sentinel)
    removeFile(outFile)
  }
}

/** Photograph a real Linux window or the screen. */
export function captureNativeLinux({ mode, app, targetPath }) {
  const session = sessionType()
  const run = (bin, args) => spawnSync(bin, args, { encoding: 'utf8', timeout: 60000 })
  if (mode === 'screen') {
    const attempts = []
    if (session === 'x11') {
      if (findExecutable('scrot')) attempts.push([findExecutable('scrot'), [targetPath]])
      if (findExecutable('gnome-screenshot')) attempts.push([findExecutable('gnome-screenshot'), ['-f', targetPath]])
      if (findExecutable('spectacle')) attempts.push([findExecutable('spectacle'), ['-b', '-n', '-o', targetPath]])
      if (findExecutable('import')) attempts.push([findExecutable('import'), ['-window', 'root', targetPath]])
    }
    if (findExecutable('grim')) attempts.push([findExecutable('grim'), [targetPath]])
    if (findExecutable('gnome-screenshot')) attempts.push([findExecutable('gnome-screenshot'), ['-f', targetPath]])
    if (findExecutable('spectacle')) attempts.push([findExecutable('spectacle'), ['-b', '-n', '-o', targetPath]])
    for (const [bin, args] of attempts) {
      removeFile(targetPath)
      const result = run(bin, args)
      if (result.status === 0 && isFile(targetPath)) return { file: targetPath, window: undefined, bounds: undefined, method: bin }
    }
    throw new Error('No Linux screen-capture backend worked (tried scrot, gnome-screenshot, spectacle, grim, import). On Wayland a desktop portal prompt may be required.')
  }
  let windowId
  if (session === 'x11' && findExecutable('xdotool') !== undefined) {
    const result = run(findExecutable('xdotool'), ['getactivewindow'])
    if (result.status === 0) windowId = String(result.stdout ?? '').trim()
  }
  if (windowId !== undefined && windowId !== '') {
    try {
      captureX11Window(windowId, targetPath)
      return { file: targetPath, window: app, bounds: undefined, method: 'x11 window' }
    } catch (error) {
      throw new Error(`Linux window capture failed: ${error.message}`)
    }
  }
  if (session === 'wayland' && findExecutable('gnome-screenshot') !== undefined) {
    const result = run(findExecutable('gnome-screenshot'), ['-w', '-f', targetPath])
    if (result.status === 0 && isFile(targetPath)) return { file: targetPath, window: app, bounds: undefined, method: 'gnome-screenshot -w' }
  }
  throw new Error('Linux window capture needs an X11 session with xdotool and a screenshot backend (import, maim, scrot or xwd+convert). On Wayland use a computer-use tool or the user.')
}
/**
 * Windows real capture adapter.
 *
 * Opens a real Windows PowerShell console window, runs the command inside it,
 * finds that window and captures it with the Win32 PrintWindow API (falling
 * back to a foreground screen grab of its rectangle); screen/window capture
 * use the same helper. The PowerShell helper is lib/win-capture.ps1. This
 * adapter only captures real windows; a failed capture returns an explicit
 * error. Opt-in created images go through created.js.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  ensureDir, findExecutable, isFile, removeFile,
} from './util.js'

/** Tee-Object writes UTF-16LE (with BOM) in Windows PowerShell 5.1 and UTF-8 in PS 7. */
export function decodePowerShellOutput(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le')
  }
  return buffer.toString('utf8').replace(/^\uFEFF/, '')
}

function readOutputText(file) {
  return isFile(file) ? decodePowerShellOutput(readFileSync(file)) : ''
}

const HELPER = fileURLToPath(new URL('./win-capture.ps1', import.meta.url))

function powershellPath() {
  const found = findExecutable(['powershell.exe', 'powershell', 'pwsh.exe', 'pwsh'])
  if (found !== undefined) return found
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  const candidate = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return isFile(candidate) ? candidate : undefined
}

/** Single-quoted PowerShell string literal. */
export function psQuote(value) {
  return "'" + String(value ?? '').replace(/'/g, "''") + "'"
}

function runHelper(args, timeoutMs) {
  const ps = powershellPath()
  if (ps === undefined) throw new Error('Windows PowerShell was not found, so native Windows capture is unavailable. Use a computer-use/browser tool or ask the user.')
  const result = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER, ...args], {
    encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
  })
  if (result.error) throw new Error(`Windows capture helper could not run: ${result.error.message}`)
  if (result.status !== 0) {
    const detail = `${String(result.stderr ?? '')}${String(result.stdout ?? '')}`.trim()
    throw new Error(detail === '' ? `Windows capture helper failed (exit ${result.status}).` : detail)
  }
  return result
}

/** Capture capabilities on Windows. */
export function capabilitiesWin32() {
  const ps = powershellPath()
  return {
    platform: 'win32',
    terminal: {
      ready: ps !== undefined,
      method: 'Windows PowerShell console window + Win32 window capture',
      tools: ps === undefined ? [] : [path.basename(ps)],
      notes: ps === undefined
        ? ['Windows PowerShell was not found; use a computer-use/browser tool.']
        : ['Needs an interactive desktop session; Win11 may host the console in Windows Terminal.'],
    },
    window: { ready: ps !== undefined, tools: ps === undefined ? [] : ['PrintWindow', 'CopyFromScreen'], notes: [] },
    screen: { ready: ps !== undefined, tools: ps === undefined ? [] : ['CopyFromScreen'], notes: [] },
    summary: ps === undefined ? 'not detected' : 'Windows: PowerShell console + Win32 window capture',
    recommended: ps === undefined ? 'none' : 'terminal',
  }
}

/** Build the inner PowerShell script that runs inside the new console window. */
export function buildInnerScript({ command, cwd, title, outFile, sentinel, doneFile, grid }) {
  const commandB64 = Buffer.from(command, 'utf8').toString('base64')
  const displayB64 = Buffer.from(command, 'utf8').toString('base64')
  const lines = [
    "$ErrorActionPreference = 'Continue'",
    `try { $Host.UI.RawUI.WindowTitle = ${psQuote(title)} } catch {}`,
    'try {',
    `  $ws = New-Object System.Management.Automation.Host.Size(${grid.columns}, ${grid.rows})`,
    `  $bs = New-Object System.Management.Automation.Host.Size(${grid.columns}, ${grid.rows})`,
    '  $Host.UI.RawUI.BufferSize = $bs',
    '  $Host.UI.RawUI.WindowSize = $ws',
    '} catch {}',
    'Clear-Host',
    `Set-Location -LiteralPath ${psQuote(cwd)}`,
    `Write-Host ('PS ' + (Get-Location).Path + '> ' + [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${displayB64}')))`,
    `$cmd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${commandB64}'))`,
    '$global:LASTEXITCODE = 0',
    '$script:lpOk = $true',
    `try { Invoke-Expression $cmd 2>&1 | Tee-Object -FilePath ${psQuote(outFile)} } catch { Write-Host $_.Exception.Message; $script:lpOk = $false }`,
    '$lpCode = 0',
    'if ($LASTEXITCODE -ne $null -and $LASTEXITCODE -ne 0) { $lpCode = $LASTEXITCODE } elseif (-not $script:lpOk) { $lpCode = 1 }',
    "Write-Host ''",
    "Write-Host ('[exit {0}]' -f $lpCode)",
    `[IO.File]::WriteAllText(${psQuote(sentinel)}, [string]$lpCode)`,
    `for ($i = 0; $i -lt 1200; $i++) { if (Test-Path -LiteralPath ${psQuote(doneFile)}) { break }; Start-Sleep -Milliseconds 200 }`,
  ]
  return lines.join('\n')
}

/** Take a real screenshot of a Windows console window running the command. */
export async function captureTerminalWin32({ command, cwd, targetPath, grid, waitMs = 20000, stateDir }) {
  if (powershellPath() === undefined) throw new Error('Windows PowerShell was not found; native terminal capture is unavailable.')
  const workDir = path.join(stateDir, 'captures')
  ensureDir(workDir)
  const token = Math.random().toString(16).slice(2, 10)
  const title = `PES-ALC capture ${token}`
  const outFile = path.join(workDir, `win-terminal-${token}.out`)
  const sentinel = path.join(workDir, `win-terminal-${token}.sentinel`)
  const doneFile = path.join(workDir, `win-terminal-${token}.done`)
  const metaFile = path.join(workDir, `win-terminal-${token}.meta`)
  const inner = buildInnerScript({ command, cwd, title, outFile, sentinel, doneFile, grid })
  const innerBase64 = Buffer.from(inner, 'utf16le').toString('base64')
  try {
    try {
      runHelper([
        '-Mode', 'terminal', '-OutFile', targetPath, '-InnerBase64', innerBase64,
        '-Title', title, '-OutText', outFile, '-Sentinel', sentinel, '-DoneFile', doneFile,
        '-MetaFile', metaFile,
        '-WaitMs', String(Math.max(1000, Number(waitMs) || 20000)),
      ], Math.max(30000, (Number(waitMs) || 20000) + 50000))
    } catch (error) {
      // Keep any output the terminal already produced, even when capture failed.
      const partial = readOutputText(outFile).trim()
      if (partial !== '') error.outputText = partial
      throw error
    }
    if (!isFile(targetPath)) {
      const error = new Error('Windows terminal capture produced no image.')
      const partial = readOutputText(outFile).trim()
      if (partial !== '') error.outputText = partial
      throw error
    }
    const outputText = readOutputText(outFile)
    const method = isFile(metaFile) ? readFileSync(metaFile, 'utf8').trim() : ''
    return { file: targetPath, window: title, bounds: undefined, grid: { columns: grid.columns, rows: grid.rows }, outputText: outputText.trim(), method: method || 'printwindow' }
  } finally {
    removeFile(sentinel)
    removeFile(doneFile)
    removeFile(metaFile)
    removeFile(outFile)
  }
}

/** Photograph a real Windows window or the screen. */
export function captureNativeWin32({ mode, app, targetPath }) {
  if (powershellPath() === undefined) throw new Error('Windows PowerShell was not found; native capture is unavailable.')
  const metaFile = `${targetPath}.meta`
  const args = ['-Mode', mode === 'screen' ? 'screen' : 'window', '-OutFile', targetPath, '-MetaFile', metaFile]
  if (mode !== 'screen' && app !== undefined && String(app).trim() !== '') args.push('-App', String(app).trim())
  try {
    runHelper(args, 45000)
    if (!isFile(targetPath)) throw new Error('Windows native capture produced no image.')
    const method = isFile(metaFile) ? readFileSync(metaFile, 'utf8').trim() : ''
    return { file: targetPath, window: app, bounds: undefined, method: method || (mode === 'screen' ? 'CopyFromScreen' : 'PrintWindow') }
  } finally {
    removeFile(metaFile)
  }
}
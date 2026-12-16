# PES-ALC installer for Windows (PowerShell 5.1+).
# Copies the self-contained skills\pes-alc folder into user-level skill directories.
param(
  [switch]$Project,
  [switch]$All,
  [switch]$DryRun,
  [switch]$Uninstall,
  [string[]]$Target = @(),
  [switch]$Help
)
$ErrorActionPreference = 'Stop'

function Show-Usage {
  @'
PES-ALC installer (Windows PowerShell)

Usage:
  .\scripts\install.ps1 [options]

Options:
  -Project              install into .\.agents\skills\pes-alc (plus .claude / .cline when present)
  -All                  also install to $HOME\.claude\skills and $HOME\.cline\skills
  -Target <dir>         install into <dir>\pes-alc (repeatable; skips the default targets)
  -Uninstall            remove the pes-alc folder from the selected targets
  -DryRun               print what would be done; change nothing
  -Help                 show this help

Default user-level targets:
  $HOME\.agents\skills\pes-alc   (Codex, Cursor/Grok Build, GitHub Copilot / VS Code, Gemini CLI,
                                   OpenCode, Devin Local, Roo Code, DeepSeek Harness, ...)
  $HOME\.claude\skills\pes-alc   (Claude Code; added when .claude exists or -All)
  $HOME\.cline\skills\pes-alc    (Cline; added when .cline exists or -All)

Requires Node.js 20 or newer for the CLI (the installer only copies files).
'@
}

if ($Help) { Show-Usage; exit 0 }

$Source = (Join-Path $PSScriptRoot '..\skills\pes-alc') | Resolve-Path -ErrorAction SilentlyContinue
if ($null -eq $Source -or -not (Test-Path (Join-Path $Source 'SKILL.md'))) {
  Write-Error 'skills\pes-alc\SKILL.md was not found next to this installer.'
  exit 1
}
$Source = $Source.Path

$Targets = @()
if ($Target.Count -gt 0) {
  foreach ($root in $Target) { $Targets += (Join-Path $root 'pes-alc') }
} elseif ($Project) {
  $Targets += (Join-Path (Get-Location) '.agents\skills\pes-alc')
  if ($All -or (Test-Path (Join-Path (Get-Location) '.claude'))) { $Targets += (Join-Path (Get-Location) '.claude\skills\pes-alc') }
  if ($All -or (Test-Path (Join-Path (Get-Location) '.cline'))) { $Targets += (Join-Path (Get-Location) '.cline\skills\pes-alc') }
} else {
  $Targets += (Join-Path $HOME '.agents\skills\pes-alc')
  if ($All -or (Test-Path (Join-Path $HOME '.claude'))) { $Targets += (Join-Path $HOME '.claude\skills\pes-alc') }
  if ($All -or (Test-Path (Join-Path $HOME '.cline'))) { $Targets += (Join-Path $HOME '.cline\skills\pes-alc') }
}

if ($Uninstall) {
  foreach ($dest in $Targets) {
    if ($DryRun) { Write-Host "[dry-run] would remove $dest"; continue }
    if (Test-Path $dest) { Remove-Item -LiteralPath $dest -Recurse -Force; Write-Host "Removed $dest" }
    else { Write-Host "Not installed: $dest" }
  }
  exit 0
}

foreach ($dest in $Targets) {
  if ($DryRun) { Write-Host "[dry-run] would copy skills\pes-alc -> $dest"; continue }
  $parent = Split-Path -Parent $dest
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  if (Test-Path $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  Copy-Item -Path (Join-Path $Source '*') -Destination $dest -Recurse -Force
  Write-Host "Installed PES-ALC -> $dest"
}

if ($DryRun) { exit 0 }

$node = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $node) {
  Write-Host 'Warning: Node.js was not found. PES-ALC needs Node.js 20 or newer to run.' -ForegroundColor Yellow
  Write-Host 'Install Node from https://nodejs.org and open a new terminal.'
  exit 0
}
$majorText = (& node -p "process.versions.node.split('.')[0]")
if ([int]$majorText -lt 20) {
  Write-Host "Warning: Node.js $majorText found; PES-ALC needs Node.js 20 or newer." -ForegroundColor Yellow
  exit 0
}
& node (Join-Path $Targets[0] 'scripts\pes-alc.mjs') --version
Write-Host ''
Write-Host 'Next: open a new session in your agent harness and say:'
Write-Host '  "Use PES-ALC to complete the lab in <folder>. Check with me at the start."'
Write-Host 'In Claude Code / Copilot / Cursor you can also type /pes-alc; in Codex, $pes-alc.'
